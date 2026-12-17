import React from 'react';

export function PeakconomicsLogo() {
  return (
    <span className="inline-flex select-none items-center gap-2.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/logo.png"
        alt="Peakconomics"
        width={28}
        height={28}
        className="h-7 w-7 shrink-0 rounded-[2px] object-cover"
      />
      <span className="flex flex-col leading-none">
        <span className="font-serif text-[17px] font-medium tracking-tight text-[#F0EDE4]">
          Peakconomics
        </span>
        <span className="mt-1 text-[9px] font-medium uppercase tracking-[0.14em] text-[#A3AC9E]">
          Economics Problem Solving
        </span>
      </span>
    </span>
  );
}
