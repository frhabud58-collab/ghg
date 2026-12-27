import { useState } from 'react';
import {
  Smartphone,
  Shield,
  Zap,
  Headphones,
  Cable,
  Watch,
  BatteryCharging,
  Wrench,
  Package,
} from 'lucide-react';

interface ProductThumbProps {
  src?: string | null;
  alt: string;
  category?: string;
  className?: string;
}

function getCategoryIcon(category = '') {
  if (category.includes('موبايل')) return Smartphone;
  if (category.includes('جراب') || category.includes('اسكرين')) return Shield;
  if (category.includes('شاحن')) return Zap;
  if (category.includes('سماعة')) return Headphones;
  if (category.includes('كابل')) return Cable;
  if (category.includes('ساعة')) return Watch;
  if (category.includes('باور')) return BatteryCharging;
  if (category.includes('غيار')) return Wrench;
  return Package;
}

export function ProductThumb({ src, alt, category = '', className = 'w-12 h-12 rounded-lg' }: ProductThumbProps) {
  const [failed, setFailed] = useState(false);
  const Icon = getCategoryIcon(category);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`object-cover bg-white border border-slate-200/80 ${className}`}
      />
    );
  }

  return (
    <div
      className={`flex items-center justify-center bg-slate-100 text-slate-500 border border-slate-200/80 ${className}`}
      aria-label={alt}
    >
      <Icon className="w-1/2 h-1/2 stroke-[1.6]" />
    </div>
  );
}
