'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';

export type DefaultBrandMode =
  | 'SAME_AS_SUPPLIER'
  | 'EXISTING'
  | 'CREATE_NEW'
  | 'MULTI_BRAND';

export interface SimpleBrandOption {
  id: string;
  name: string;
  hindi_name: string | null;
}

export interface NeedsReviewRuleSummary {
  id: string;
  prefix: string;
  brandOverrideId: string | null;
  brandOverrideName: string | null;
  subgroupName: string | null;
}

interface SupplierDefaultBrandSelectorProps {
  isHi: boolean;
  supplierName: string;
  brands: SimpleBrandOption[];
  mode: DefaultBrandMode;
  onModeChange: (mode: DefaultBrandMode) => void;
  sameAsSupplierName: string;
  onSameAsSupplierNameChange: (val: string) => void;
  existingBrandId: string;
  onExistingBrandIdChange: (val: string) => void;
  newBrandName: string;
  onNewBrandNameChange: (val: string) => void;
  disabled?: boolean;
  compact?: boolean;
}

export function SupplierDefaultBrandSelector({
  isHi,
  supplierName,
  brands,
  mode,
  onModeChange,
  sameAsSupplierName,
  onSameAsSupplierNameChange,
  existingBrandId,
  onExistingBrandIdChange,
  newBrandName,
  onNewBrandNameChange,
  disabled = false,
  compact = false,
}: SupplierDefaultBrandSelectorProps) {
  const effectiveSameName = (sameAsSupplierName || supplierName || '').trim().replace(/\s+/g, ' ');

  const options: { value: DefaultBrandMode; label: string }[] = [
    {
      value: 'SAME_AS_SUPPLIER',
      label: isHi ? 'सप्लायर के नाम जैसा' : 'Same as supplier',
    },
    {
      value: 'EXISTING',
      label: isHi ? 'मौजूदा ब्रांड चुनें' : 'Choose existing brand',
    },
    {
      value: 'CREATE_NEW',
      label: isHi ? 'नया ब्रांड बनाएं' : 'Create new brand',
    },
    {
      value: 'MULTI_BRAND',
      label: isHi ? 'यह सप्लायर कई ब्रांड बेचता है' : 'This supplier sells several brands',
    },
  ];

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {options.map((opt) => {
          const active = mode === opt.value;
          return (
            <label
              key={opt.value}
              className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                active
                  ? 'border-[#17307A] bg-blue-50/70 text-[#17307A]'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              } ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
            >
              <input
                type="radio"
                name="default-brand-mode"
                value={opt.value}
                checked={active}
                disabled={disabled}
                onChange={() => onModeChange(opt.value)}
                className="h-3.5 w-3.5 text-[#17307A]"
              />
              <span>{opt.label}</span>
            </label>
          );
        })}
      </div>

      {mode === 'SAME_AS_SUPPLIER' && (
        <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
          <label className="block text-[11px] font-semibold text-slate-600">
            {isHi ? 'ब्रांड का नाम (संपादित कर सकते हैं)' : 'Brand name (editable)'}
          </label>
          <input
            type="text"
            disabled={disabled}
            value={sameAsSupplierName}
            onChange={(e) => onSameAsSupplierNameChange(e.target.value)}
            placeholder={isHi ? 'सप्लायर या ब्रांड का नाम' : 'Brand name'}
            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17307A]"
          />
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#17307A]">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isHi
                ? `ब्रांड: ${effectiveSameName || '—'}`
                : `Brand: ${effectiveSameName || '—'}`}
            </span>
          </div>
          <p className="text-[11px] text-slate-500">
            {isHi
              ? 'सहेजने पर समान नाम वाला मौजूदा ब्रांड चुना जाएगा या नया बन जाएगा।'
              : 'On save, uses any existing brand with this name or creates a new one automatically.'}
          </p>
        </div>
      )}

      {mode === 'EXISTING' && (
        <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
          <label className="block text-[11px] font-semibold text-slate-600">
            {isHi ? 'मौजूदा ब्रांड चुनें *' : 'Choose existing brand *'}
          </label>
          <select
            disabled={disabled}
            value={existingBrandId}
            onChange={(e) => onExistingBrandIdChange(e.target.value)}
            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17307A]"
          >
            <option value="">{isHi ? 'ब्रांड चुनें' : 'Select brand'}</option>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {isHi && b.hindi_name ? b.hindi_name : b.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {mode === 'CREATE_NEW' && (
        <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
          <label className="block text-[11px] font-semibold text-slate-600">
            {isHi ? 'नए ब्रांड का नाम *' : 'New brand name *'}
          </label>
          <input
            type="text"
            disabled={disabled}
            value={newBrandName}
            onChange={(e) => onNewBrandNameChange(e.target.value)}
            placeholder={isHi ? 'नए ब्रांड का नाम लिखें' : 'Enter new brand name'}
            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17307A]"
          />
          <p className="text-[11px] text-slate-500">
            {isHi
              ? 'यह नाम आपके मौजूदा ब्रांड सूची में अद्वितीय होना चाहिए।'
              : 'Follows inventory uniqueness rules (must be unique per distributor).'}
          </p>
        </div>
      )}

      {mode === 'MULTI_BRAND' && (
        <div className="p-3 rounded-xl border border-purple-200 bg-purple-50/70 text-purple-950 flex items-start gap-2 text-xs">
          <Info className="w-4 h-4 text-purple-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-bold">
              {isHi
                ? 'कोई एक डिफ़ॉल्ट ब्रांड नहीं'
                : 'No single default brand'}
            </div>
            <p className="text-[11px] text-purple-900">
              {isHi
                ? 'प्रत्येक आइटम का ब्रांड उपसर्ग नियमों से तय होगा। जिन आइटम पर कोई सटीक नियम लागू नहीं होगा, वे समीक्षा आवश्यक के रूप में चिह्नित होंगे और स्टॉक में जोड़ने से पहले आपको उन पर ब्रांड चुनना होगा।'
                : 'No single default is set. Item brands come from prefix rules, and lines without a matching prefix rule are flagged Needs Review and block commit until you assign a brand.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

interface NeedsReviewRulesPromptProps {
  isHi: boolean;
  supplierName: string;
  rules: NeedsReviewRuleSummary[];
  onResetAll: () => Promise<void> | void;
  onKeep: () => void;
  onReviewIndividually: () => void;
}

export function NeedsReviewRulesPrompt({
  isHi,
  supplierName,
  rules,
  onResetAll,
  onKeep,
  onReviewIndividually,
}: NeedsReviewRulesPromptProps) {
  const [resetting, setResetting] = useState(false);

  if (rules.length === 0) return null;

  const summary = rules
    .map((r) => {
      const target =
        r.brandOverrideName ||
        r.subgroupName ||
        (isHi ? 'अन्य ब्रांड' : 'other brand');
      return `${r.prefix} -> ${target}`;
    })
    .join(', ');

  return (
    <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 space-y-3 text-xs sm:text-sm">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-bold text-amber-950">
            {isHi
              ? `${supplierName}: पुराने उपसर्ग नियम समीक्षा के लिए शेष हैं`
              : `${supplierName}: Old prefix rules need review`}
          </div>
          <p className="text-xs text-amber-900">
            {isHi
              ? `ये पुराने नियम अन्य ब्रांड की ओर इशारा करते हैं: ${summary}। क्या इन्हें रीसेट करें?`
              : `These old rules point to other brands: ${summary}. Reset them?`}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-7">
        <button
          type="button"
          disabled={resetting}
          onClick={async () => {
            setResetting(true);
            try {
              await onResetAll();
            } finally {
              setResetting(false);
            }
          }}
          className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
        >
          {resetting
            ? isHi
              ? 'रीसेट हो रहा है...'
              : 'Resetting...'
            : isHi
            ? 'सभी रीसेट करें'
            : 'Reset all'}
        </button>
        <button
          type="button"
          disabled={resetting}
          onClick={onKeep}
          className="px-3 py-1.5 rounded-lg border border-amber-400 bg-white text-amber-950 text-xs font-semibold hover:bg-amber-100"
        >
          {isHi ? 'बनाए रखें' : 'Keep'}
        </button>
        <button
          type="button"
          disabled={resetting}
          onClick={onReviewIndividually}
          className="px-3 py-1.5 rounded-lg bg-[#17307A] text-white text-xs font-bold hover:bg-[#11255e]"
        >
          {isHi ? 'अलग-अलग जांचें' : 'Review individually'}
        </button>
      </div>
    </div>
  );
}
