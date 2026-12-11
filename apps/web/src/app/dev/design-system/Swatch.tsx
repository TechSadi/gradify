'use client';

import { useCallback, useState } from 'react';

interface SwatchProps {
  token: string;
  label?: string;
}

/** Shows the value the browser really uses, not a copy that could go stale. */
export function Swatch({ token, label = token }: SwatchProps) {
  const [value, setValue] = useState('');
  const readValue = useCallback(
    (element: HTMLElement | null) => {
      if (element) setValue(getComputedStyle(element).getPropertyValue(token).toUpperCase());
    },
    [token],
  );
  return (
    <div ref={readValue} className="overflow-hidden rounded-input border">
      <div className="h-[52px]" style={{ background: `var(${token})` }} />
      <div className="px-2.5 py-2">
        <div className="text-meta font-bold break-words">{label}</div>
        <div className="font-mono text-[11px] text-muted-foreground">{value}</div>
      </div>
    </div>
  );
}
