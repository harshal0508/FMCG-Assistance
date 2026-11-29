import React from 'react';

export default function BillLoading() {
  return (
    <div className="max-w-4xl mx-auto space-y-3 sm:space-y-5 animate-pulse">
      {/* Top Toolbar Skeleton */}
      <div className="flex items-center justify-between gap-2">
        <div className="h-8 w-24 bg-slate-200 rounded-lg" />
        <div className="flex items-center gap-1.5">
          <div className="h-8 w-28 bg-slate-200 rounded-lg" />
          <div className="h-8 w-16 bg-slate-200 rounded-lg" />
          <div className="h-8 w-16 bg-slate-200 rounded-lg" />
        </div>
      </div>

      {/* Mode Switcher Skeleton Card */}
      <div className="bg-white rounded-xl border border-slate-200/90 p-3 shadow-2xs space-y-3">
        <div className="flex items-center justify-between">
          <div className="space-y-1">
            <div className="h-2.5 w-20 bg-slate-200 rounded" />
            <div className="h-4 w-36 bg-slate-200 rounded" />
          </div>
          <div className="h-6 w-28 bg-slate-100 rounded-full" />
        </div>
        <div className="h-9 w-full bg-slate-100 rounded-lg" />
      </div>

      {/* Bill Canvas Skeleton */}
      <div className="bg-white rounded-xl sm:rounded-2xl border border-slate-200/90 shadow-xs p-4 sm:p-8 space-y-4">
        {/* Bill Header Skeleton */}
        <div className="flex justify-between items-start pb-4 border-b border-slate-100">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-slate-200" />
              <div className="space-y-1">
                <div className="h-4 w-32 bg-slate-200 rounded" />
                <div className="h-3 w-48 bg-slate-100 rounded" />
              </div>
            </div>
            <div className="h-3 w-40 bg-slate-100 rounded" />
          </div>
          <div className="space-y-1 text-right">
            <div className="h-4 w-20 bg-slate-100 rounded-full ml-auto" />
            <div className="h-4 w-28 bg-slate-200 rounded ml-auto" />
            <div className="h-3 w-24 bg-slate-100 rounded ml-auto" />
          </div>
        </div>

        {/* Billed To Box Skeleton */}
        <div className="bg-slate-50 p-3 rounded-xl border border-slate-100 space-y-1.5">
          <div className="h-2.5 w-16 bg-slate-200 rounded" />
          <div className="h-4 w-36 bg-slate-200 rounded" />
          <div className="h-3 w-48 bg-slate-100 rounded" />
        </div>

        {/* Items List Skeleton */}
        <div className="space-y-2 pt-2">
          <div className="h-3 w-20 bg-slate-200 rounded" />
          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 p-2 space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="pt-2 first:pt-0 flex justify-between items-center">
                <div className="space-y-1">
                  <div className="h-3.5 w-40 bg-slate-200 rounded" />
                  <div className="h-2.5 w-24 bg-slate-100 rounded" />
                </div>
                <div className="h-4 w-16 bg-slate-200 rounded" />
              </div>
            ))}
          </div>
        </div>

        {/* UPI QR & Totals Skeleton */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-3 p-3 bg-slate-50 rounded-xl">
            <div className="w-20 h-20 bg-slate-200 rounded-lg shrink-0" />
            <div className="space-y-1.5 flex-1">
              <div className="h-3 w-28 bg-slate-200 rounded" />
              <div className="h-2.5 w-36 bg-slate-100 rounded" />
              <div className="h-4 w-20 bg-slate-200 rounded" />
            </div>
          </div>
          <div className="space-y-2 p-3 bg-slate-50 rounded-xl">
            <div className="flex justify-between">
              <div className="h-3 w-20 bg-slate-200 rounded" />
              <div className="h-3 w-16 bg-slate-200 rounded" />
            </div>
            <div className="flex justify-between">
              <div className="h-3 w-20 bg-slate-200 rounded" />
              <div className="h-3 w-16 bg-slate-200 rounded" />
            </div>
            <div className="flex justify-between pt-2 border-t border-slate-200">
              <div className="h-4 w-24 bg-slate-300 rounded" />
              <div className="h-4 w-20 bg-slate-300 rounded" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
