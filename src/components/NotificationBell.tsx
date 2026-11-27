import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, PanelRightOpen } from 'lucide-react';
import { api } from '../lib/api';
import { useRouter } from '../lib/router';
import { formatDateTimeIN, type NotificationItem } from '../types';
import { NotificationsPanel, notificationCategoryIcon } from './NotificationsPanel';
import { ListRowsSkeleton } from './Skeleton';

export function NotificationBell() {
  const { navigate } = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await api<{ items: NotificationItem[]; unreadCount: number }>('/notifications');
      setItems(res.items);
      setUnreadCount(res.unreadCount);
    } catch {
      // ignore background poll failures
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
    const es = new EventSource('/api/events');
    es.addEventListener('notification:new', () => {
      void loadNotifications();
    });
    return () => es.close();
  }, [loadNotifications]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handleOpenItem = async (item: NotificationItem) => {
    if (!item.read) {
      try {
        await api(`/notifications/${item.id}/read`, { method: 'POST' });
        setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, read: true } : x)));
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch {
        // ignore read sync error
      }
    }
    setOpen(false);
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

  const visibleItems = filterMode === 'unread' ? items.filter((i) => !i.read) : items;

  return (
    <>
      <div ref={ref} className="relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label={`Notifications (${unreadCount} unread)`}
          aria-expanded={open}
          className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[#102b4e] hover:bg-[#1a3a66] text-[#d5e3ff] hover:text-white border border-[#3e608b]/80 transition-colors cursor-pointer"
        >
          <Bell className="w-4 h-4" />
          {unreadCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#da7912] text-white text-[10px] font-bold flex items-center justify-center tabular-nums border border-[#001633]">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </button>

        {open && (
          <div
            role="dialog"
            aria-label="Notification center"
            className="fixed sm:absolute inset-x-0 sm:inset-x-auto bottom-0 sm:bottom-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 bg-white text-[#191c1e] border border-[#e0e3e6] rounded-t-2xl sm:rounded-xl shadow-2xl z-50 overflow-hidden"
          >
            <div className="sm:hidden pt-2 pb-1 flex justify-center bg-[#f7f9fc]">
              <span className="w-10 h-1 rounded-full bg-[#c4c6cf]" aria-hidden="true" />
            </div>
            <div className="px-4 py-3 border-b border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-[#001633]">Alerts & Activity</div>
                <div className="text-[11px] text-[#74777f] tabular-nums">
                  {unreadCount} unread alert(s)
                </div>
              </div>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleMarkAllRead()}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#3e608b] hover:text-[#001633] cursor-pointer whitespace-nowrap"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Mark all read</span>
                  </button>
                )}
              </div>
            </div>

            <div className="px-4 py-2 border-b border-[#e0e3e6] bg-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-0.5 bg-[#f2f4f7] rounded">
                <button
                  type="button"
                  onClick={() => setFilterMode('all')}
                  className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                    filterMode === 'all' ? 'bg-white text-[#001633] shadow-xs' : 'text-[#44474e]'
                  }`}
                >
                  All ({items.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMode('unread')}
                  className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                    filterMode === 'unread' ? 'bg-white text-[#001633] shadow-xs' : 'text-[#44474e]'
                  }`}
                >
                  Unread ({unreadCount})
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setDrawerOpen(true);
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#001633] hover:underline cursor-pointer whitespace-nowrap"
              >
                <PanelRightOpen className="w-3.5 h-3.5 text-[#3e608b]" />
                <span>Open Panel</span>
              </button>
            </div>

            <div className="max-h-[55vh] overflow-y-auto divide-y divide-[#e0e3e6]">
              {loading ? (
                <ListRowsSkeleton rows={3} />
              ) : visibleItems.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#74777f]">
                  {filterMode === 'unread'
                    ? 'No unread alerts right now.'
                    : 'No alerts for your workspace right now.'}
                </div>
              ) : (
                visibleItems.slice(0, 8).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleOpenItem(item)}
                    className={`w-full px-4 py-3 text-left flex items-start gap-3 transition-colors cursor-pointer ${
                      item.read ? 'bg-white hover:bg-[#f7f9fc]' : 'bg-[#d5e3ff]/20 hover:bg-[#d5e3ff]/35'
                    }`}
                  >
                    <div className="mt-0.5 shrink-0">{notificationCategoryIcon(item.category)}</div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={`text-xs ${
                            item.read ? 'font-medium text-[#191c1e]' : 'font-bold text-[#001633]'
                          }`}
                        >
                          {item.title}
                        </span>
                        {!item.read && (
                          <span className="text-[10px] font-bold text-[#b55f06] shrink-0">
                            Unread
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#44474e] line-clamp-2">{item.body}</p>
                      <div className="text-[11px] text-[#74777f] tabular-nums">
                        {item.category} · {formatDateTimeIN(item.createdAt)}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-[#e0e3e6] bg-[#f7f9fc] flex items-center justify-between">
              <span className="text-[11px] text-[#74777f] tabular-nums">
                Showing {Math.min(visibleItems.length, 8)} of {visibleItems.length}
              </span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setDrawerOpen(true);
                }}
                className="text-xs font-semibold text-[#001633] hover:underline cursor-pointer"
              >
                View Full Notifications Panel →
              </button>
            </div>
          </div>
        )}
      </div>

      <NotificationsPanel
        variant="drawer"
        open={drawerOpen}
        onClose={() => {
          setDrawerOpen(false);
          void loadNotifications();
        }}
        defaultPageSize={10}
      />
    </>
  );
}
