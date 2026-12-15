import React from 'react';

export function PeakconomicsLogo() {
  return (
    <span className="inline-flex select-none items-center gap-2.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/logo.png"
        alt="Peakconomics"
        width={30}
        height={30}
        className="h-[30px] w-[30px] shrink-0 rounded-md border border-white/15 object-cover"
      />
      <span className="flex flex-col leading-none">
        <span className="font-serif text-[15px] font-black tracking-tight text-white">Peakconomics</span>
        <span className="mt-1 text-[10px] font-medium text-white/60">OSN Economics Platform</span>
      </span>
    </span>
  );
}
