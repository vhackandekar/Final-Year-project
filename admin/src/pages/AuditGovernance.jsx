import { useState, useEffect, useCallback } from 'react';
import { Sliders, Save, FileText, RefreshCw } from 'lucide-react';
import { getThresholds, updateThresholds, getAuditLogs, getPharmacies } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';

export default function AuditGovernance() {
  const { user } = useAuth();
  const isMonitor = user?.role === 'PLATFORM_MONITOR';
  const [pharmacies, setPharmacies] = useState([]);
  const [selectedPharmacyId, setSelectedPharmacyId] = useState('');
  const [config, setConfig] = useState({
    ocrAutoVerifyConfidence: 70,
    refillAlertLeadDays: 3,
    lowStockThreshold: 20,
    maxOtcQtyDefault: 10,
    blockHighSeverityInteractions: true
  });
  const [pharmacyRules, setPharmacyRules] = useState({
    maxOtcQtyPerOrder: 10,
    maxControlledQtyPerOrder: 5,
    requirePrescriptionAboveQty: 6
  });
  const [pharmacyName, setPharmacyName] = useState('');
  const [reason, setReason] = useState('');
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isMonitor) {
      getPharmacies().then(res => setPharmacies(res.data || [])).catch(() => {});
    }
  }, [isMonitor]);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const filterPharm = isMonitor ? (selectedPharmacyId || undefined) : undefined;
      const [threshRes, logsRes] = await Promise.all([
        getThresholds(filterPharm),
        getAuditLogs(filterPharm)
      ]);
      if (threshRes.data?.config) setConfig(threshRes.data.config);
      if (threshRes.data?.pharmacy) {
        setPharmacyName(threshRes.data.pharmacy.name);
        if (threshRes.data.pharmacy.rules) setPharmacyRules(threshRes.data.pharmacy.rules);
      } else {
        setPharmacyName('');
      }
      setLogs(logsRes.data || []);
    } catch {
      toast.error('Failed to load governance & audit data');
    } finally {
      setLoading(false);
    }
  }, [isMonitor, selectedPharmacyId]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const activePharmacyId = user?.pharmacyId || (isMonitor ? selectedPharmacyId : '');

  const handleSaveThresholds = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateThresholds({
        pharmacyId: activePharmacyId || undefined,
        ...(isMonitor ? {
          ocrAutoVerifyConfidence: Number(config.ocrAutoVerifyConfidence),
          refillAlertLeadDays: Number(config.refillAlertLeadDays),
          lowStockThreshold: Number(config.lowStockThreshold),
          maxOtcQtyDefault: Number(config.maxOtcQtyDefault),
          blockHighSeverityInteractions: Boolean(config.blockHighSeverityInteractions)
        } : {}),
        pharmacyRules: activePharmacyId ? {
          maxOtcQtyPerOrder: Number(pharmacyRules.maxOtcQtyPerOrder),
          maxControlledQtyPerOrder: Number(pharmacyRules.maxControlledQtyPerOrder),
          requirePrescriptionAboveQty: Number(pharmacyRules.requirePrescriptionAboveQty)
        } : undefined,
        reason: reason.trim() || 'Threshold updated via Governance console'
      });
      toast.success('Thresholds & rules updated and logged!');
      setReason('');
      fetchAll();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update thresholds');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
        <div>
          <h1>Governance, Thresholds & Audit Trail</h1>
          <p>
            Role: <strong>{user?.role}</strong>
            {pharmacyName ? ` · Scoped Pharmacy: ${pharmacyName}` : ' · Platform-Wide Oversight'}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {isMonitor && (
            <select
              className="filter-select"
              value={selectedPharmacyId}
              onChange={(e) => setSelectedPharmacyId(e.target.value)}
            >
              <option value="">All Kopargaon Pharmacies</option>
              {pharmacies.map(p => (
                <option key={p._id} value={p._id}>{p.name} ({p.code})</option>
              ))}
            </select>
          )}
          <button className="btn btn-secondary" onClick={fetchAll}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      {/* Threshold Controls (FR35) */}
      <div className="card" style={{ marginBottom: 24, padding: 20 }}>
        <div className="card-header" style={{ paddingBottom: 12, marginBottom: 16 }}>
          <h3><Sliders size={16} /> AI & Safety Gate Thresholds</h3>
        </div>
        <form onSubmit={handleSaveThresholds}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 16 }}>
            <div className="form-group">
              <label className="form-label">OCR Auto-Verify Confidence (%){!isMonitor ? ' (Monitor only)' : ''}</label>
              <input
                type="number" min="10" max="100" className="form-control"
                disabled={!isMonitor}
                value={config.ocrAutoVerifyConfidence}
                onChange={e => setConfig(p => ({ ...p, ocrAutoVerifyConfidence: e.target.value }))}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Refill Alert Lead Days{!isMonitor ? ' (Monitor only)' : ''}</label>
              <input
                type="number" min="1" max="30" className="form-control"
                disabled={!isMonitor}
                value={config.refillAlertLeadDays}
                onChange={e => setConfig(p => ({ ...p, refillAlertLeadDays: e.target.value }))}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Low Stock Threshold (Units){!isMonitor ? ' (Monitor only)' : ''}</label>
              <input
                type="number" min="1" max="500" className="form-control"
                disabled={!isMonitor}
                value={config.lowStockThreshold}
                onChange={e => setConfig(p => ({ ...p, lowStockThreshold: e.target.value }))}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Default Max OTC Qty{!isMonitor ? ' (Monitor only)' : ''}</label>
              <input
                type="number" min="1" max="100" className="form-control"
                disabled={!isMonitor}
                value={config.maxOtcQtyDefault}
                onChange={e => setConfig(p => ({ ...p, maxOtcQtyDefault: e.target.value }))}
              />
            </div>
            {activePharmacyId && (
              <>
                <div className="form-group">
                  <label className="form-label">Pharmacy Max OTC Qty</label>
                  <input
                    type="number" min="1" max="100" className="form-control"
                    value={pharmacyRules.maxOtcQtyPerOrder}
                    onChange={e => setPharmacyRules(p => ({ ...p, maxOtcQtyPerOrder: e.target.value }))}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Pharmacy Max Controlled Qty</label>
                  <input
                    type="number" min="1" max="50" className="form-control"
                    value={pharmacyRules.maxControlledQtyPerOrder}
                    onChange={e => setPharmacyRules(p => ({ ...p, maxControlledQtyPerOrder: e.target.value }))}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Require Rx Above Qty</label>
                  <input
                    type="number" min="1" max="50" className="form-control"
                    value={pharmacyRules.requirePrescriptionAboveQty}
                    onChange={e => setPharmacyRules(p => ({ ...p, requirePrescriptionAboveQty: e.target.value }))}
                  />
                </div>
              </>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: isMonitor ? 'pointer' : 'not-allowed', fontSize: 13, opacity: isMonitor ? 1 : 0.6 }}>
              <input
                type="checkbox"
                disabled={!isMonitor}
                checked={config.blockHighSeverityInteractions}
                onChange={e => setConfig(p => ({ ...p, blockHighSeverityInteractions: e.target.checked }))}
              />
              <span>Block High-Severity Drug Interactions Automatically</span>
            </label>
            <input
              type="text"
              className="form-control"
              style={{ flex: 1, minWidth: 220 }}
              placeholder="Audit reason for threshold modification..."
              value={reason}
              onChange={e => setReason(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Save size={15} /> {saving ? 'Saving...' : 'Save Thresholds'}
            </button>
          </div>
        </form>
      </div>

      {/* Immutable Audit Log Table (FR36) */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="card-header" style={{ padding: '16px 20px' }}>
          <h3><FileText size={16} /> Gate Decisions & Override Audit Log ({logs.length})</h3>
        </div>
        {loading ? (
          <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>Loading audit logs...</div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Actor</th>
                <th>Pharmacy</th>
                <th>Gate</th>
                <th>Action</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {logs.map(log => (
                <tr key={log._id}>
                  <td style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                    {new Date(log.timestamp || log.createdAt).toLocaleString('en-IN')}
                  </td>
                  <td>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{log.actorId?.name || log.actorRole}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{log.actorRole}</div>
                  </td>
                  <td style={{ fontSize: 12 }}>{log.pharmacyId?.name || 'Global / System'}</td>
                  <td>
                    <span className="status-badge confirmed">{log.gateName}</span>
                  </td>
                  <td>
                    <span className={`status-badge ${log.action === 'REJECTED' || log.action === 'OVERRIDDEN' ? 'rejected' : 'delivered'}`}>
                      {log.action}
                    </span>
                  </td>
                  <td style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 360 }}>{log.reason}</td>
                </tr>
              ))}
              {logs.length === 0 && (
                <tr><td colSpan="6" style={{ textAlign: 'center', padding: 32, color: 'var(--text-muted)' }}>No gate logs recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
