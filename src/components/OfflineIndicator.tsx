import React, { useEffect, useRef, useState } from 'react';
import { Wifi, WifiOff, RefreshCw, AlertTriangle } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { PendingSyncItem } from '../types';
import {
  flushPendingSyncQueue,
  getActiveSessionUid,
  getPendingSyncQueue,
  subscribePendingSync
} from '../lib/persistenceSync';

export const OfflineIndicator: React.FC = () => {
  const { isOnline } = useOnlineStatus();
  const [showReconnected, setShowReconnected] = useState(false);
  const [pendingItems, setPendingItems] = useState<PendingSyncItem[]>(() =>
    getPendingSyncQueue(getActiveSessionUid())
  );
  const [retrying, setRetrying] = useState(false);
  const wasOfflineRef = useRef(false);

  useEffect(() => {
    const unsubscribe = subscribePendingSync((uid, items) => {
      const activeUid = getActiveSessionUid();
      if (!activeUid || (uid && uid !== activeUid)) {
        setPendingItems([]);
        return;
      }
      setPendingItems(items || []);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
      setShowReconnected(false);
    } else if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      setShowReconnected(true);
      const activeUid = getActiveSessionUid();
      if (activeUid) {
        flushPendingSyncQueue(activeUid).catch(() => {});
      }
      const timer = setTimeout(() => setShowReconnected(false), 3500);
      return () => clearTimeout(timer);
    }
  }, [isOnline]);

  const handleRetrySync = async () => {
    const activeUid = getActiveSessionUid();
    if (!activeUid || !isOnline || retrying) return;
    setRetrying(true);
    try {
      await flushPendingSyncQueue(activeUid);
    } finally {
      setRetrying(false);
    }
  };

  const failedCount = pendingItems.filter((i) => i.status === 'SYNC_FAILED').length;
  const pendingCount = pendingItems.length;

  if (isOnline && !showReconnected && pendingCount === 0) return null;

  if (!isOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white shadow-lg border border-amber-400/40"
      >
        <WifiOff className="h-3.5 w-3.5 shrink-0" />
        <span>
          Offline Mode — {pendingCount > 0 ? `${pendingCount} edit(s) queued for sync` : 'Using UID-scoped local cache'}
        </span>
      </div>
    );
  }

  if (pendingCount > 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`fixed bottom-4 left-4 z-50 flex items-center gap-2.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white shadow-lg border ${
          failedCount > 0
            ? 'bg-rose-600 border-rose-400/40'
            : 'bg-amber-600 border-amber-400/40'
        }`}
      >
        {failedCount > 0 ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${retrying ? 'animate-spin' : ''}`} />
        )}
        <span>
          {failedCount > 0
            ? `${failedCount} change(s) failed cloud sync (${pendingCount} queued)`
            : `${pendingCount} change(s) pending cloud sync`}
        </span>
        <button
          type="button"
          onClick={handleRetrySync}
          disabled={retrying}
          className="ml-1 rounded-lg bg-white/20 hover:bg-white/30 px-2 py-0.5 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
        >
          {retrying ? 'Syncing...' : 'Retry Sync'}
        </button>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg border border-emerald-400/40"
    >
      <Wifi className="h-3.5 w-3.5 shrink-0" />
      <span>Back Online — Cloud sync resumed</span>
    </div>
  );
};
