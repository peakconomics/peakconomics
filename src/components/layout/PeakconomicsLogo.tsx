import React from 'react';

export function PeakconomicsLogo() {
  return (
    <span className="inline-flex select-none items-center gap-2.5">
      <svg width="30" height="30" viewBox="0 0 28 28" fill="none" aria-hidden="true" className="shrink-0">
        <rect x="1.5" y="1.5" width="25" height="25" rx="6" fill="#2D6A4F" stroke="#74C69D" strokeOpacity="0.5" />
        <path d="M6.5 20.5L13.5 9.5L21.5 20.5" stroke="#EAF2ED" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M7 10.5L21 19.5" stroke="#74C69D" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 2" />
        <circle cx="13.5" cy="14.5" r="2.1" fill="#FBBF24" />
      </svg>
      <span className="flex flex-col leading-none">
        <span className="font-serif text-[15px] font-black tracking-tight text-white">Peakconomics</span>
        <span className="mt-1 text-[10px] font-medium text-white/60">OSN Economics Platform</span>
      </span>
    </span>
  );
}
