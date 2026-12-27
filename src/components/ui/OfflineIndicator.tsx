import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 no-print">
      <div className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold shadow-lg flex items-center gap-2 whitespace-nowrap">
        <WifiOff className="w-4 h-4 shrink-0" />
        <span>لا يوجد اتصال بالإنترنت — ستتم المزامنة تلقائياً عند عودة الشبكة</span>
      </div>
    </div>
  );
}
