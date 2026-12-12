'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Vuelve a leer los pedidos cada 30 s con la pestaña visible, para ver los estados que llegan de MasterShop. */
export function RefrescoPanel() {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, 30_000);
    return () => clearInterval(t);
  }, [router]);
  return null;
}
