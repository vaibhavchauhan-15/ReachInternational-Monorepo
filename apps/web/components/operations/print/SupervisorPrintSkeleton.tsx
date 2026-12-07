"use client";

import React from "react";

export const SupervisorPrintSkeleton = React.memo(
  function SupervisorPrintSkeleton() {
    return (
      <div className="bg-white text-black p-2.5 sm:p-4 rounded-xl border border-neutral-300 shadow-sm flex flex-col justify-between text-xs font-sans max-w-[210mm] mx-auto space-y-3 w-full animate-pulse select-none">
        <div className="pb-2 border-b-2 border-neutral-900 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="w-28 sm:w-36 h-9 rounded bg-neutral-200" />
            <div className="flex-1 text-center flex flex-col items-center gap-1.5">
              <div className="w-56 sm:w-80 h-4.5 rounded bg-neutral-300" />
              <div className="w-40 sm:w-60 h-3 rounded bg-neutral-200" />
            </div>
            <div className="w-28 sm:w-36 hidden sm:block" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-neutral-200">
            <div className="h-3 rounded bg-neutral-200 w-3/4" />
            <div className="h-3 rounded bg-neutral-200 w-2/3" />
            <div className="h-3 rounded bg-neutral-200 w-1/2" />
            <div className="h-3 rounded bg-neutral-200 w-4/5" />
          </div>
        </div>
        <div className="grid grid-cols-4 gap-2 p-2 rounded-lg border border-neutral-200 bg-neutral-100">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="flex flex-col items-center gap-1">
              <div className="w-16 h-2 rounded bg-neutral-300" />
              <div className="w-12 h-4 rounded bg-neutral-300" />
            </div>
          ))}
        </div>
        <div className="border border-neutral-900 rounded overflow-hidden">
          <div className="grid grid-cols-9 bg-neutral-100 border-b border-neutral-900 py-1.5 px-1">
            {[...Array(9)].map((_, idx) => (
              <div key={idx} className="h-3 rounded bg-neutral-300 mx-1" />
            ))}
          </div>
          <div className="divide-y divide-neutral-200">
            {[...Array(8)].map((_, rIdx) => (
              <div
                key={rIdx}
                className="grid grid-cols-9 py-2 px-1 items-center bg-white"
              >
                <div className="h-2.5 rounded bg-neutral-200 mx-2 w-4" />
                <div className="h-2.5 rounded bg-neutral-200 mx-1 w-12" />
                <div className="h-2.5 rounded bg-neutral-200 mx-1 w-16" />
                <div className="h-2.5 rounded bg-neutral-200 mx-1 w-14" />
                <div className="h-2.5 rounded bg-neutral-200 mx-1 w-16" />
                <div className="h-2.5 rounded bg-neutral-200 mx-1 w-14" />
                <div className="h-2.5 rounded bg-neutral-200 mx-1 w-8" />
                <div className="h-2.5 rounded bg-neutral-200 mx-1 w-12" />
                <div className="h-2.5 rounded bg-neutral-200 mx-1 w-16" />
              </div>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3 pt-3 border-t border-neutral-300">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col items-center gap-1.5">
              <div className="w-24 h-3 rounded bg-neutral-300" />
              <div className="w-32 h-4 border-b border-neutral-300" />
              <div className="w-20 h-2.5 rounded bg-neutral-200" />
              <div className="w-28 h-2 rounded bg-neutral-200 mt-1" />
            </div>
          ))}
        </div>
      </div>
    );
  }
);
SupervisorPrintSkeleton.displayName = "SupervisorPrintSkeleton";
