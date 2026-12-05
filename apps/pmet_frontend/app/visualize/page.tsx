'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';

/** The viewer is now part of each result (/tasks/<id>?view=heatmap); old links land there. */
function Forward() {
  const router = useRouter();
  const task = useSearchParams()?.get('task');
  useEffect(() => {
    router.replace(task ? `/tasks/${encodeURIComponent(task)}?view=heatmap` : '/tasks');
  }, [task, router]);
  return null;
}

export default function VisualizePage() {
  return (
    <Suspense>
      <Forward />
    </Suspense>
  );
}
