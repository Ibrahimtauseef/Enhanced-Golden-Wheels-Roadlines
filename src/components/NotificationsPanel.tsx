import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  FileWarning,
  Gavel,
  IndianRupee,
  RefreshCw,
  Route,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useRouter } from '../lib/router';
import { formatDateTimeIN, type NotificationItem } from '../types';
import { PaginationBar } from './PaginationBar';
import { ListRowsSkeleton } from './Skeleton';

type CategoryFilter = 'ALL' | NotificationItem['category'];

const CATEGORY_OPTIONS: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'MATCH', label: 'Route Matches' },
  { id: 'BID', label: 'Bids' },
  { id: 'ESCROW', label: 'Escrow' },
  { id: 'TRIP', label: 'Trips' },
  { id: 'KYC', label: 'KYC' },
  { id: 'DISPUTE', label: 'Disputes' },
];

export function notificationCategoryIcon(cat: NotificationItem['category']) {
  switch (cat) {
    case 'MATCH':
      return <BellRing className="w-4 h-4 text-[#da7912]" aria-hidden="true" />;
    case 'BID':
      return <Tag className="w-4 h-4 text-[#da7912]" aria-hidden="true" />;
    case 'ESCROW':
      return <IndianRupee className="w-4 h-4 text-[#218653]" aria-hidden="true" />;
    case 'TRIP':
      return <Route className="w-4 h-4 text-[#1e4b85]" aria-hidden="true" />;
    case 'KYC':
      return <ShieldCheck className="w-4 h-4 text-[#3e608b]" aria-hidden="true" />;
    case 'DISPUTE':
      return <Gavel className="w-4 h-4 text-[#ba1a1a]" aria-hidden="true" />;
    default:
      return <FileWarning className="w-4 h-4 text-[#44474e]" aria-hidden="true" />;
  }
}

export function notificationCategoryLabel(cat: NotificationItem['category']): string {
  switch (cat) {
    case 'MATCH':
      return 'Route Alert Match';
    case 'BID':
      return 'Freight Bid';
    case 'ESCROW':
      return 'Escrow Ledger';
    case 'TRIP':
      return 'Live Trip';
    case 'KYC':
      return 'Compliance & KYC';
    case 'DISPUTE':
      return 'Dispute Desk';
    default:
      return 'Platform Alert';
  }
}

interface NotificationsPanelProps {
  variant?: 'card' | 'drawer';
  open?: boolean;
  onClose?: () => void;
  defaultPageSize?: number;
  title?: string;
}

export function NotificationsPanel({
  variant = 'card',
  open = true,
  onClose,
  defaultPageSize = 5,
  title = 'Notifications & Alerts Panel',
}: NotificationsPanelProps) {
  const { navigate } = useRouter();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<CategoryFilter>('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await api<{ items: NotificationItem[]; unreadCount: number }>('/notifications');
      setItems(res.items);
      setUnreadCount(res.unreadCount);
    } catch {
      // ignore transient background poll failure
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (variant === 'drawer' && !open) return;
    void loadNotifications();
    const es = new EventSource('/api/events');
    es.addEventListener('notification:new', () => {
      void loadNotifications();
    });
    return () => es.close();
  }, [loadNotifications, open, variant]);

  useEffect(() => {
    if (variant !== 'drawer' || !open || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open, variant]);

  const markRead = async (id: string) => {
    try {
      await api(`/notifications/${id}/read`, { method: 'POST' });
      setItems((prev) => prev.map((x) => (x.id === id ? { ...x, read: true } : x)));
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // ignore
    }
  };

  const handleOpenItem = async (item: NotificationItem) => {
    if (!item.read) {
      await markRead(item.id);
    }
    if (variant === 'drawer' && onClose) onClose();
    navigate(item.targetUrl);
  };

  const handleMarkAllRead = async () => {
    try {
      await api('/notifications/read-all', { method: 'POST' });
      setItems((prev) => prev.map((x) => ({ ...x, read: true })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (category !== 'ALL' && item.category !== category) return false;
      if (unreadOnly && item.read) return false;
      return true;
    });
  }, [items, category, unreadOnly]);

  const pagedItems = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredItems.slice(start, start + pageSize);
  }, [filteredItems, page, pageSize]);

  if (variant === 'drawer' && !open) return null;

  const panelBody = (
    <div
      className={
        variant === 'drawer'
          ? 'flex flex-col h-full bg-white text-[#191c1e]'
          : 'bg-white border border-[#e0e3e6] rounded-lg overflow-hidden'
      }
    >
      {variant === 'drawer' && (
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-[#f7f9fc]">
          <span className="w-10 h-1 rounded-full bg-[#c4c6cf]" aria-hidden="true" />
        </div>
      )}
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Bell className="w-4 h-4 text-[#001633] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-bold text-[#001633] truncate">
              {title}
            </h2>
            <div className="text-[11px] text-[#44474e] tabular-nums">
              {unreadCount} unread · {items.length} total alerts
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadNotifications()}
            aria-label="Refresh notifications"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#c4c6cf] bg-white text-[#001633] hover:bg-[#f2f4f7] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              className="inline-flex items-center gap-1 h-9 px-2.5 rounded-lg border border-[#c4c6cf] bg-white text-xs font-semibold text-[#001633] hover:bg-[#f2f4f7] cursor-pointer whitespace-nowrap"
            >
              <CheckCheck className="w-3.5 h-3.5 text-[#218653]" />
              <span>Mark all read</span>
            </button>
          )}
          {variant === 'drawer' && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications panel"
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#c4c6cf] bg-white text-[#44474e] hover:text-[#001633] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Category & Unread Controls */}
      <div className="px-4 py-2.5 border-b border-[#e0e3e6] bg-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 flex-wrap">
          {CATEGORY_OPTIONS.map((opt) => {
            const count =
              opt.id === 'ALL'
                ? items.length
                : items.filter((i) => i.category === opt.id).length;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setCategory(opt.id);
                  setPage(1);
                }}
                className={`px-2.5 py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  category === opt.id
                    ? 'bg-[#001633] text-white'
                    : 'bg-[#f2f4f7] text-[#44474e] hover:text-[#001633]'
                }`}
              >
                {opt.label}
                {count > 0 ? ` (${count})` : ''}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            setUnreadOnly((v) => !v);
            setPage(1);
          }}
          className={`px-2.5 py-1.5 rounded border text-xs font-semibold cursor-pointer whitespace-nowrap ${
            unreadOnly
              ? 'border-[#da7912] bg-[#fff3e6] text-[#b55f06]'
              : 'border-[#c4c6cf] bg-white text-[#44474e] hover:text-[#001633]'
          }`}
        >
          {unreadOnly ? 'Showing Unread' : 'Unread Only'}
        </button>
      </div>

      {/* Alert List */}
      <div
        className={`divide-y divide-[#e0e3e6] ${
          variant === 'drawer' ? 'flex-1 overflow-y-auto' : ''
        }`}
      >
        {loading ? (
          <ListRowsSkeleton rows={4} />
        ) : pagedItems.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <div className="text-sm font-semibold text-[#001633]">No matching notifications</div>
            <p className="text-xs text-[#44474e]">
              {unreadOnly || category !== 'ALL'
                ? 'Try clearing your category or unread filter to inspect earlier alerts.'
                : 'Workspace alerts for bids, escrow, trips, and compliance will appear here.'}
            </p>
            {(unreadOnly || category !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setCategory('ALL');
                  setUnreadOnly(false);
                  setPage(1);
                }}
                className="mt-1 px-3 py-1.5 rounded border border-[#c4c6cf] text-xs font-semibold text-[#001633] hover:bg-[#f2f4f7] cursor-pointer"
              >
                Show All Alerts
              </button>
            )}
          </div>
        ) : (
          pagedItems.map((item) => (
            <div
              key={item.id}
              className={`p-4 flex flex-col gap-2 transition-colors ${
                item.read ? 'bg-white hover:bg-[#f7f9fc]' : 'bg-[#d5e3ff]/20 hover:bg-[#d5e3ff]/35'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="mt-0.5 shrink-0">{notificationCategoryIcon(item.category)}</div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void handleOpenItem(item)}
                      className={`text-left text-xs sm:text-sm hover:underline cursor-pointer ${
                        item.read ? 'font-medium text-[#191c1e]' : 'font-bold text-[#001633]'
                      }`}
                    >
                      {item.title}
                    </button>
                    {!item.read && (
                      <span className="text-[11px] font-bold text-[#b55f06] shrink-0 whitespace-nowrap">
                        Unread
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#44474e] leading-relaxed">{item.body}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#74777f]">
                    <span className="tabular-nums">
                      {notificationCategoryLabel(item.category)} · {formatDateTimeIN(item.createdAt)}
                    </span>
                    <div className="flex items-center gap-2">
                      {!item.read && (
                        <button
                          type="button"
                          onClick={() => void markRead(item.id)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#3e608b] hover:text-[#001633] cursor-pointer whitespace-nowrap"
                        >
                          <Check className="w-3 h-3" />
                          <span>Mark read</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleOpenItem(item)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#001633] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        <span>Open</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {filteredItems.length > 0 && (
        <PaginationBar
          compact
          totalItems={filteredItems.length}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
          pageSizeOptions={[5, 10, 20]}
          itemLabel="alerts"
        />
      )}
    </div>
  );

  if (variant === 'drawer') {
    return (
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end bg-[#001633]/50 no-print"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => {
          if (e.target === e.currentTarget && onClose) onClose();
        }}
      >
        <div className="w-full sm:max-w-lg h-[85vh] sm:h-full rounded-t-2xl sm:rounded-none shadow-2xl border-t sm:border-t-0 sm:border-l border-[#e0e3e6] overflow-hidden">
          {panelBody}
        </div>
      </div>
    );
  }

  return panelBody;
}
