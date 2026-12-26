import React from 'react';

export function PeakconomicsLogo() {
  return (
    <span className="inline-flex min-w-0 select-none items-center gap-2 md:gap-2.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/logo.png"
        alt="Peakconomics"
        width={28}
        height={28}
        className="h-6 w-6 shrink-0 rounded-[2px] object-cover md:h-7 md:w-7"
      />
      <span className="flex min-w-0 flex-col leading-none">
        <span className="whitespace-nowrap font-serif text-[15px] font-semibold leading-none tracking-tight text-[#F0EDE4] md:text-[17px] md:font-medium">
          Peakconomics
        </span>
        <span className="mt-1 hidden whitespace-nowrap text-[9px] font-medium uppercase tracking-[0.14em] text-[#A3AC9E] lg:block">
          Economics Problem Solving
        </span>
      </span>
    </span>
  );
}
