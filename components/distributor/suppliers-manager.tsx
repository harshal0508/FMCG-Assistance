'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Building2,
  Plus,
  Edit3,
  Trash2,
  Save,
  X,
  FileUp,
  SlidersHorizontal,
  AlertCircle,
  CheckCircle2,
  History,
  AlertTriangle,
} from 'lucide-react';
import { useTranslation } from '@/lib/i18n/context';
import { formatUnambiguousDate } from '@/lib/format-date';
import { LAYOUT_DISPLAY_NAMES, TemplateKey } from '@/lib/services/supplier-invoice/types';
import { PinUnlockModal } from '@/components/distributor/pin-unlock-modal';
import {
  DefaultBrandMode,
  NeedsReviewRuleSummary,
  NeedsReviewRulesPrompt,
  SupplierDefaultBrandSelector,
} from '@/components/distributor/supplier-default-brand-selector';

interface BrandItem {
  id: string;
  name: string;
  hindi_name: string | null;
}

interface SubgroupItem {
  id: string;
  brandId: string;
  name: string;
  normalizedName: string;
  hindiName: string | null;
}

interface PrefixRuleItem {
  id: string;
  prefix: string;
  normalizedPrefix: string;
  subgroupId: string | null;
  subgroupName: string | null;
  subgroupHindiName: string | null;
  brandOverrideId: string | null;
  brandOverrideName: string | null;
  needsReview: boolean;
}

interface LayoutVersionItem {
  id: string;
  versionNumber: number;
  baseTemplateKey: string;
  createdByName: string | null;
  createdAt: string;
}

interface SupplierItem {
  id: string;
  name: string;
  defaultBrandId: string | null;
  defaultBrand: { id: string; name: string; hindiName: string | null } | null;
  multiBrand: boolean;
  isMultiBrand: boolean;
  committedInvoiceCount?: number;
  templateKey: TemplateKey;
  prefixRules: PrefixRuleItem[];
  layoutVersions: LayoutVersionItem[];
  brandMarginMap: Record<string, number>;
  abbreviations?: Record<string, string>;
  hasNeedsReviewRules?: boolean;
  pageConfig: Record<string, any>;
  defaultMarginPercent: number | null;
  isActive: boolean;
  invoiceCount: number;
  aliasCount: number;
}

interface PrefixFormRow {
  prefix: string;
  subgroupName: string;
  brandOverrideId: string;
  needsReview?: boolean;
}

export default function SuppliersManager() {
  const { language } = useTranslation();
  const isHi = language === 'hi';
  const searchParams = useSearchParams();

  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [brands, setBrands] = useState<BrandItem[]>([]);
  const [subgroups, setSubgroups] = useState<SubgroupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Form fields
  const [name, setName] = useState('');
  const [defaultBrandMode, setDefaultBrandMode] = useState<DefaultBrandMode>('SAME_AS_SUPPLIER');
  const [sameAsSupplierName, setSameAsSupplierName] = useState('');
  const [sameAsTouched, setSameAsTouched] = useState(false);
  const [defaultBrandId, setDefaultBrandId] = useState('');
  const [newBrandName, setNewBrandName] = useState('');
  const [isMultiBrand, setIsMultiBrand] = useState(false);
  const [editingCommittedCount, setEditingCommittedCount] = useState(0);

  // PIN & post-save needs-review prompt state
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinSensitiveAction, setPinSensitiveAction] = useState(false);
  const [pendingAction, setPendingAction] = useState<'LOAD' | 'SAVE' | 'RESET_RULES' | null>(null);
  const [needsReviewPrompt, setNeedsReviewPrompt] = useState<{
    supplierId: string;
    supplierName: string;
    rules: NeedsReviewRuleSummary[];
  } | null>(null);
  const [defaultMarginPercent, setDefaultMarginPercent] = useState('');
  const [prefixRows, setPrefixRows] = useState<PrefixFormRow[]>([]);
  const [abbrRows, setAbbrRows] = useState<{ abbr: string; full: string }[]>([]);
  const [marginRows, setMarginRows] = useState<{ brandId: string; margin: string }[]>([]);
  const [rateTolerancePaise, setRateTolerancePaise] = useState('50');
  const [repeatHeaderOnEveryPage, setRepeatHeaderOnEveryPage] = useState(true);
  const [deduplicateOrgDupTripCopies, setDeduplicateOrgDupTripCopies] = useState(true);
  const [ignorePageSubtotals, setIgnorePageSubtotals] = useState(true);
  const [showAdvancedRules, setShowAdvancedRules] = useState(false);

  const getLayoutLabel = (key: string) => {
    const entry = LAYOUT_DISPLAY_NAMES[key as TemplateKey];
    if (!entry) return key;
    return isHi ? entry.hi : entry.en;
  };

  const loadData = useCallback(async (): Promise<SupplierItem[]> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/distributor/suppliers');
      const data = await res.json();
      if (res.status === 423 || data?.requiresPinVerification) {
        setPendingAction('LOAD');
        setPinSensitiveAction(false);
        setPinModalOpen(true);
        return [];
      }
      if (!res.ok) {
        setError(data.error || (isHi ? 'सप्लायर लोड नहीं हो सके।' : 'Failed to load suppliers.'));
        return [];
      }
      const list: SupplierItem[] = data.suppliers || [];
      setSuppliers(list);
      setBrands(data.brands || []);
      setSubgroups(data.subgroups || []);
      return list;
    } catch {
      setError(isHi ? 'नेटवर्क त्रुटि।' : 'Network error loading suppliers.');
      return [];
    } finally {
      setLoading(false);
    }
  }, [isHi]);

  const openCreateModal = () => {
    setEditingId(null);
    setName('');
    setDefaultBrandMode('SAME_AS_SUPPLIER');
    setSameAsSupplierName('');
    setSameAsTouched(false);
    setDefaultBrandId('');
    setNewBrandName('');
    setIsMultiBrand(false);
    setEditingCommittedCount(0);
    setDefaultMarginPercent('');
    setPrefixRows([{ prefix: '', subgroupName: '', brandOverrideId: '' }]);
    setAbbrRows([]);
    setMarginRows([]);
    setRateTolerancePaise('50');
    setRepeatHeaderOnEveryPage(true);
    setDeduplicateOrgDupTripCopies(true);
    setIgnorePageSubtotals(true);
    setShowAdvancedRules(false);
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (s: SupplierItem) => {
    setEditingId(s.id);
    setName(s.name);
    setDefaultBrandMode(
      s.multiBrand
        ? 'MULTI_BRAND'
        : s.defaultBrandId
        ? 'EXISTING'
        : 'SAME_AS_SUPPLIER'
    );
    setSameAsSupplierName(s.name);
    setSameAsTouched(false);
    setDefaultBrandId(s.defaultBrandId || '');
    setNewBrandName('');
    setIsMultiBrand(Boolean(s.isMultiBrand || s.multiBrand));
    setEditingCommittedCount(s.committedInvoiceCount || 0);
    setDefaultMarginPercent(
      s.defaultMarginPercent !== null && s.defaultMarginPercent !== undefined
        ? String(s.defaultMarginPercent)
        : ''
    );
    const pRows: PrefixFormRow[] = (s.prefixRules || []).map((r) => ({
      prefix: r.prefix,
      subgroupName: r.subgroupName || '',
      brandOverrideId: r.brandOverrideId || '',
      needsReview: r.needsReview,
    }));
    setPrefixRows(pRows);
    const aRows = Object.entries(s.abbreviations || {}).map(([abbr, full]) => ({
      abbr,
      full: String(full || ''),
    }));
    setAbbrRows(aRows);
    const mRows = Object.entries(s.brandMarginMap || {}).map(([brandId, margin]) => ({
      brandId,
      margin: String(margin),
    }));
    setMarginRows(mRows);
    setRateTolerancePaise(String(s.pageConfig?.rateTolerancePaise ?? 50));
    setRepeatHeaderOnEveryPage(s.pageConfig?.repeatHeaderOnEveryPage !== false);
    setDeduplicateOrgDupTripCopies(s.pageConfig?.deduplicateOrgDupTripCopies !== false);
    setIgnorePageSubtotals(s.pageConfig?.ignorePageSubtotalsAndCarriedForward !== false);
    setShowAdvancedRules(false);
    setError(null);
    setModalOpen(true);
  };

  useEffect(() => {
    loadData().then((list) => {
      const reviewId = searchParams.get('reviewSupplierId');
      if (reviewId && list.length > 0) {
        const match = list.find((s) => s.id === reviewId);
        if (match) openEditModal(match);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const executeSave = async () => {
    if (!name.trim()) {
      setError(isHi ? 'कृपया सप्लायर का नाम लिखें।' : 'Please enter supplier name.');
      return;
    }
    if (defaultBrandMode === 'EXISTING' && !defaultBrandId) {
      setError(isHi ? 'कृपया मौजूदा ब्रांड चुनें।' : 'Please choose an existing brand.');
      return;
    }
    if (defaultBrandMode === 'SAME_AS_SUPPLIER' && !(sameAsSupplierName.trim() || name.trim())) {
      setError(isHi ? 'कृपया ब्रांड का नाम लिखें।' : 'Please enter a brand name.');
      return;
    }
    if (defaultBrandMode === 'CREATE_NEW' && !newBrandName.trim()) {
      setError(isHi ? 'कृपया नए ब्रांड का नाम लिखें।' : 'Please enter a new brand name.');
      return;
    }

    const effectiveMultiBrand = defaultBrandMode === 'MULTI_BRAND' || isMultiBrand;
    const cleanedPrefixRules = prefixRows
      .filter((r) => r.prefix.trim())
      .map((r) => ({
        prefix: r.prefix.trim(),
        subgroupName: r.subgroupName.trim(),
        brandOverrideId: effectiveMultiBrand && r.brandOverrideId ? r.brandOverrideId : null,
      }));

    const missingSubgroupRule = cleanedPrefixRules.find((r) => !r.subgroupName);
    if (missingSubgroupRule) {
      setError(
        isHi
          ? `उपसर्ग "${missingSubgroupRule.prefix}" के लिए उत्पाद समूह लिखें।`
          : `Enter product group (subgroup) for prefix "${missingSubgroupRule.prefix}".`
      );
      return;
    }

    setSaving(true);
    setError(null);
    setSuccessMsg(null);

    const brandMarginMap: Record<string, number> = {};
    for (const row of marginRows) {
      const val = parseFloat(row.margin);
      if (row.brandId && Number.isFinite(val) && val >= 0) {
        brandMarginMap[row.brandId] = val;
      }
    }

    const abbreviations: Record<string, string> = {};
    for (const row of abbrRows) {
      const k = row.abbr.trim();
      const v = row.full.trim();
      if (k && v) {
        abbreviations[k] = v;
      }
    }

    const payload = {
      id: editingId,
      name: name.trim(),
      defaultBrandMode,
      defaultBrandId: defaultBrandMode === 'EXISTING' ? defaultBrandId : null,
      defaultBrandName:
        defaultBrandMode === 'SAME_AS_SUPPLIER'
          ? sameAsSupplierName.trim() || name.trim()
          : defaultBrandMode === 'CREATE_NEW'
          ? newBrandName.trim()
          : null,
      multiBrand: defaultBrandMode === 'MULTI_BRAND',
      isMultiBrand: effectiveMultiBrand,
      defaultMarginPercent: defaultMarginPercent === '' ? null : Number(defaultMarginPercent),
      prefixRules: cleanedPrefixRules,
      abbreviations,
      brandMarginMap,
      pageConfig: {
        rateTolerancePaise: Math.max(0, Number(rateTolerancePaise) || 50),
        repeatHeaderOnEveryPage,
        deduplicateOrgDupTripCopies,
        ignorePageSubtotalsAndCarriedForward: ignorePageSubtotals,
      },
    };

    try {
      const res = await fetch('/api/distributor/suppliers', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if ((res.status === 403 || res.status === 423) && data?.requiresPinVerification) {
        setPendingAction('SAVE');
        setPinSensitiveAction(res.status === 403);
        setPinModalOpen(true);
        return;
      }
      if (!res.ok) {
        setError(data.error || (isHi ? 'सहेजने में त्रुटि।' : 'Failed to save supplier.'));
        return;
      }
      setModalOpen(false);
      setSuccessMsg(isHi ? 'सप्लायर प्रोफ़ाइल सहेजी गई।' : 'Supplier saved successfully.');
      if (Array.isArray(data.needsReviewRules) && data.needsReviewRules.length > 0 && data.supplier) {
        setNeedsReviewPrompt({
          supplierId: data.supplier.id,
          supplierName: data.supplier.name,
          rules: data.needsReviewRules,
        });
      }
      await loadData();
    } catch {
      setError(isHi ? 'नेटवर्क त्रुटि।' : 'Network error.');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSave();
  };

  const executeResetNeedsReviewRules = async () => {
    if (!needsReviewPrompt) return;
    setError(null);
    try {
      const res = await fetch('/api/distributor/suppliers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: needsReviewPrompt.supplierId,
          action: 'RESET_NEEDS_REVIEW_RULES',
        }),
      });
      const data = await res.json();
      if ((res.status === 403 || res.status === 423) && data?.requiresPinVerification) {
        setPendingAction('RESET_RULES');
        setPinSensitiveAction(res.status === 403);
        setPinModalOpen(true);
        return;
      }
      if (!res.ok) {
        setError(data.error || (isHi ? 'नियम रीसेट नहीं हो सके।' : 'Failed to reset rules.'));
        return;
      }
      setNeedsReviewPrompt(null);
      setSuccessMsg(
        isHi ? 'पुराने समीक्षा नियम हटा दिए गए।' : 'Old needs-review prefix rules were reset.'
      );
      await loadData();
    } catch {
      setError(isHi ? 'नेटवर्क त्रुटि।' : 'Network error.');
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17307A] flex items-center gap-2">
            <Building2 className="w-6 h-6 text-[#F58220]" />
            {isHi ? 'सप्लायर एवं उत्पाद समूह नियम' : 'Suppliers & Subgroup Rules'}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {isHi
              ? 'प्रत्येक सप्लायर का डिफ़ॉल्ट ब्रांड, उपसर्ग से उत्पाद समूह नियम और लेआउट इतिहास देखें।'
              : 'Configure supplier default brands, prefix-to-subgroup rules, and view layout version history.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/d/inward/import"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#17307A] text-[#17307A] text-sm font-semibold hover:bg-blue-50 transition-colors"
          >
            <FileUp className="w-4 h-4" />
            {isHi ? 'बिल आयात करें' : 'Import Invoice'}
          </Link>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#F58220] text-white text-sm font-semibold hover:bg-[#e07314] shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" />
            {isHi ? 'नया सप्लायर' : 'Add Supplier'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {needsReviewPrompt && (
        <NeedsReviewRulesPrompt
          isHi={isHi}
          supplierName={needsReviewPrompt.supplierName}
          rules={needsReviewPrompt.rules}
          onResetAll={executeResetNeedsReviewRules}
          onKeep={() => setNeedsReviewPrompt(null)}
          onReviewIndividually={() => {
            const target = suppliers.find((s) => s.id === needsReviewPrompt.supplierId);
            setNeedsReviewPrompt(null);
            if (target) openEditModal(target);
          }}
        />
      )}

      {suppliers.some((s) => s.hasNeedsReviewRules || s.prefixRules.some((r) => r.needsReview)) && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-sm flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">
              {isHi ? 'ब्रांड नियमों की समीक्षा आवश्यक है' : 'Brand rules need review'}
            </div>
            <p className="text-xs mt-0.5">
              {isHi
                ? 'समीक्षा के लिए चिह्नित उपसर्ग नियम तब तक लागू नहीं होंगे जब तक आप उन्हें उत्पाद समूह के साथ सहेज न दें।'
                : 'Prefix rules flagged for review are ignored during matching until you assign their subgroup and save.'}
            </p>
          </div>
        </div>
      )}

      {/* Supplier Cards */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          {isHi ? 'सप्लायर सूची लोड हो रही है...' : 'Loading suppliers...'}
        </div>
      ) : suppliers.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
          <Building2 className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="text-slate-700 font-medium">
            {isHi ? 'अभी कोई सप्लायर नहीं जोड़ा गया है।' : 'No suppliers configured yet.'}
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#17307A] text-white text-sm font-semibold hover:bg-[#11255e]"
          >
            <Plus className="w-4 h-4" />
            {isHi ? 'पहला सप्लायर जोड़ें' : 'Create First Supplier'}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {suppliers.map((s) => {
            const hasNeedsReviewRules = s.prefixRules.some((r) => r.needsReview);
            return (
              <div
                key={s.id}
                className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-[#17307A]">{s.name}</h2>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        {s.multiBrand ? (
                          <span className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-800 border border-purple-200 text-[11px] font-bold">
                            {isHi ? 'कई ब्रांड' : 'Several brands'}
                          </span>
                        ) : s.defaultBrand ? (
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#17307A] border border-blue-200 text-[11px] font-bold">
                            {isHi ? 'डिफ़ॉल्ट ब्रांड:' : 'Default brand:'}{' '}
                            {isHi && s.defaultBrand.hindiName
                              ? s.defaultBrand.hindiName
                              : s.defaultBrand.name}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold">
                            {isHi ? 'डिफ़ॉल्ट ब्रांड शेष' : 'Default brand unset'}
                          </span>
                        )}
                        {s.isMultiBrand && !s.multiBrand && (
                          <span className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-800 border border-purple-200 text-[11px] font-semibold">
                            {isHi ? 'बहु-ब्रांड' : 'Multi-brand'}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEditModal(s)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      {isHi ? 'संपादित करें' : 'Edit'}
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                    <div>
                      <div className="text-[11px] text-slate-500">
                        {isHi ? 'आवक बिल' : 'Invoices'}
                      </div>
                      <div className="text-sm font-bold text-slate-800">{s.invoiceCount}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">
                        {isHi ? 'अंतिम शैली' : 'Last Layout'}
                      </div>
                      <div className="text-xs font-bold text-slate-800 truncate px-1">
                        {getLayoutLabel(s.templateKey)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">
                        {isHi ? 'डिफ़ॉल्ट मार्जिन' : 'Def. Margin'}
                      </div>
                      <div className="text-sm font-bold text-slate-800">
                        {s.defaultMarginPercent !== null ? `${s.defaultMarginPercent}%` : '—'}
                      </div>
                    </div>
                  </div>

                  {/* Prefix Rules */}
                  <div>
                    <div className="text-xs font-semibold text-slate-600 mb-1.5 flex items-center justify-between">
                      <span>{isHi ? 'उपसर्ग → उत्पाद समूह' : 'Prefix → Subgroup Rules'}</span>
                      {hasNeedsReviewRules && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700">
                          <AlertTriangle className="w-3 h-3" />
                          {isHi ? 'समीक्षा आवश्यक' : 'Needs Review'}
                        </span>
                      )}
                    </div>
                    {s.prefixRules.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        {isHi ? 'कोई उपसर्ग नियम नहीं' : 'No prefix rules yet'}
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {s.prefixRules.map((rule) => (
                          <span
                            key={rule.id}
                            title={rule.needsReview ? 'NEEDS_REVIEW' : undefined}
                            className={`px-2 py-0.5 rounded-md border text-xs font-medium ${
                              rule.needsReview
                                ? 'bg-amber-50 border-amber-300 text-amber-900'
                                : 'bg-orange-50 border-orange-200 text-orange-900'
                            }`}
                          >
                            {rule.prefix} →{' '}
                            {rule.subgroupName
                              ? rule.subgroupName
                              : isHi
                              ? 'समूह समीक्षा लंबित'
                              : 'Subgroup review needed'}
                            {rule.brandOverrideName ? ` (${rule.brandOverrideName})` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* C6: Layout Changes Log */}
                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-xs font-semibold text-slate-600 mb-1.5 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-[#17307A]" />
                      {isHi ? 'लेआउट संस्करण इतिहास' : 'Layout Changes Log'}
                    </div>
                    {s.layoutVersions.length === 0 ? (
                      <p className="text-[11px] text-slate-400">
                        {isHi ? 'डिफ़ॉल्ट शैली का उपयोग हो रहा है' : 'Using built-in layout templates'}
                      </p>
                    ) : (
                      <div className="space-y-1 max-h-24 overflow-y-auto pr-1">
                        {s.layoutVersions.map((lv) => (
                          <div
                            key={lv.id}
                            className="flex items-center justify-between text-[11px] bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-100 text-slate-700"
                          >
                            <span className="font-bold text-[#17307A]">
                              v{lv.versionNumber} • {getLayoutLabel(lv.baseTemplateKey)}
                            </span>
                            <span className="text-slate-500">
                              {formatUnambiguousDate(lv.createdAt, language)}
                              {lv.createdByName ? ` • ${lv.createdByName}` : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                  <span>
                    {isHi ? 'गणना अंतर सीमा:' : 'Line math tolerance:'}{' '}
                    <strong>{s.pageConfig?.rateTolerancePaise ?? 50}p</strong>
                  </span>
                  <Link
                    href={`/d/inward/import?supplierId=${s.id}`}
                    className="font-semibold text-[#F58220] hover:underline"
                  >
                    {isHi ? 'इस सप्लायर से बिल डालें →' : 'Import Bill →'}
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-2xl shadow-xl border border-slate-200 overflow-hidden my-4">
            <div className="px-5 py-4 bg-[#17307A] text-white flex items-center justify-between">
              <h2 className="font-bold text-base">
                {editingId
                  ? isHi
                    ? 'सप्लायर संपादित करें'
                    : 'Edit Supplier'
                  : isHi
                  ? 'नया सप्लायर जोड़ें'
                  : 'Add Supplier'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-5 max-h-[82vh] overflow-y-auto">
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isHi ? 'सप्लायर नाम *' : 'Supplier Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setName(nextName);
                      if (!sameAsTouched && !editingId) {
                        setSameAsSupplierName(nextName);
                      }
                    }}
                    placeholder={isHi ? 'सप्लायर कंपनी का नाम' : 'e.g. Sample Biscuits Depot'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#17307A]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    {isHi ? 'डिफ़ॉल्ट ब्रांड विकल्प *' : 'Default Brand Setting *'}
                  </label>
                  {editingId && editingCommittedCount > 0 && (
                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      {isHi
                        ? 'इस सप्लायर के बिल दर्ज हो चुके हैं — डिफ़ॉल्ट ब्रांड बदलने के लिए पिन सत्यापन आवश्यक होगा।'
                        : 'Committed invoices exist for this supplier — changing default brand requires recent PIN verification.'}
                    </p>
                  )}
                  <SupplierDefaultBrandSelector
                    isHi={isHi}
                    supplierName={name}
                    brands={brands}
                    mode={defaultBrandMode}
                    onModeChange={(nextMode) => {
                      setDefaultBrandMode(nextMode);
                      if (nextMode === 'MULTI_BRAND') {
                        setIsMultiBrand(true);
                      }
                    }}
                    sameAsSupplierName={sameAsSupplierName}
                    onSameAsSupplierNameChange={(val) => {
                      setSameAsTouched(true);
                      setSameAsSupplierName(val);
                    }}
                    existingBrandId={defaultBrandId}
                    onExistingBrandIdChange={setDefaultBrandId}
                    newBrandName={newBrandName}
                    onNewBrandNameChange={setNewBrandName}
                    disabled={saving}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isHi ? 'डिफ़ॉल्ट मार्जिन प्रतिशत (वैकल्पिक)' : 'Default Margin % (Optional)'}
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="200"
                    value={defaultMarginPercent}
                    onChange={(e) => setDefaultMarginPercent(e.target.value)}
                    placeholder="8"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#17307A]"
                  />
                </div>

                {defaultBrandMode !== 'MULTI_BRAND' && (
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 pt-4 sm:pt-5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isMultiBrand}
                      onChange={(e) => setIsMultiBrand(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-[#17307A]"
                    />
                    {isHi
                      ? 'उपसर्ग नियम में ब्रांड बदलने की अनुमति दें'
                      : 'Allow per-prefix brand overrides'}
                  </label>
                )}
              </div>

              {/* Prefix -> Subgroup Rules */}
              <div className="space-y-2 border-t border-slate-100 pt-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-slate-800">
                      {isHi ? 'उपसर्ग → उत्पाद समूह नियम' : 'Prefix → Product Group Rules'}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {isHi
                        ? 'आइटम के शुरुआती शब्द से उत्पाद उप-समूह (व आवश्यकता पड़ने पर ब्रांड) अपने-आप चुना जाएगा।'
                        : 'Description prefix identifies the product subgroup (and optional brand override if enabled).'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPrefixRows([
                        ...prefixRows,
                        { prefix: '', subgroupName: '', brandOverrideId: '' },
                      ])
                    }
                    className="text-xs font-semibold text-[#17307A] hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {isHi ? 'जोड़ें' : 'Add'}
                  </button>
                </div>

                <datalist id="supplier-subgroup-suggestions">
                  {subgroups
                    .filter((sg) => defaultBrandMode === 'MULTI_BRAND' || isMultiBrand || sg.brandId === defaultBrandId)
                    .map((sg) => (
                      <option key={sg.id} value={sg.name} />
                    ))}
                </datalist>

                {prefixRows.map((row, idx) => (
                  <div
                    key={idx}
                    className={`flex flex-wrap sm:flex-nowrap items-center gap-2 p-2 rounded-xl border ${
                      row.needsReview && !row.subgroupName
                        ? 'bg-amber-50 border-amber-300'
                        : 'bg-slate-50/50 border-slate-200'
                    }`}
                  >
                    <input
                      type="text"
                      value={row.prefix}
                      onChange={(e) => {
                        const next = [...prefixRows];
                        next[idx].prefix = e.target.value;
                        setPrefixRows(next);
                      }}
                      placeholder={isHi ? 'उपसर्ग' : 'Prefix (e.g. GD)'}
                      className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                    />
                    <span className="text-slate-400 text-xs">→</span>
                    <input
                      type="text"
                      list="supplier-subgroup-suggestions"
                      value={row.subgroupName}
                      onChange={(e) => {
                        const next = [...prefixRows];
                        next[idx].subgroupName = e.target.value;
                        setPrefixRows(next);
                      }}
                      placeholder={isHi ? 'उत्पाद समूह लिखें' : 'Product group (e.g. Good Day)'}
                      className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                    />
                    {(defaultBrandMode === 'MULTI_BRAND' || isMultiBrand) && (
                      <select
                        value={row.brandOverrideId}
                        onChange={(e) => {
                          const next = [...prefixRows];
                          next[idx].brandOverrideId = e.target.value;
                          setPrefixRows(next);
                        }}
                        className="w-40 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        <option value="">
                          {defaultBrandMode === 'MULTI_BRAND'
                            ? isHi
                              ? 'ब्रांड चुनें'
                              : 'Select brand'
                            : isHi
                            ? 'डिफ़ॉल्ट ब्रांड ही रखें'
                            : 'Use default brand'}
                        </option>
                        {brands.map((b) => (
                          <option key={b.id} value={b.id}>
                            {isHi && b.hindi_name ? b.hindi_name : b.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={() => setPrefixRows(prefixRows.filter((_, i) => i !== idx))}
                      className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Per-Supplier Abbreviation Dictionary */}
              <div className="space-y-2 border-t border-slate-100 pt-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-slate-800">
                      {isHi ? 'संक्षिप्त नाम शब्दकोश (दुकान के नाम के लिए)' : 'Abbreviation Dictionary (Shop-Facing Names)'}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {isHi
                        ? 'बिल विवरण में आने वाले संक्षिप्त शब्दों को साफ़ उत्पाद नाम में विस्तारित करें।'
                        : 'Expand invoice shorthand (e.g. GD → Good Day) when building retailer display names.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAbbrRows([...abbrRows, { abbr: '', full: '' }])}
                    className="text-xs font-semibold text-[#17307A] hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {isHi ? 'जोड़ें' : 'Add'}
                  </button>
                </div>

                {abbrRows.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={row.abbr}
                      onChange={(e) => {
                        const next = [...abbrRows];
                        next[idx].abbr = e.target.value;
                        setAbbrRows(next);
                      }}
                      placeholder={isHi ? 'संक्षिप्त रूप' : 'Short (e.g. GD)'}
                      className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                    />
                    <span className="text-slate-400 text-xs">→</span>
                    <input
                      type="text"
                      value={row.full}
                      onChange={(e) => {
                        const next = [...abbrRows];
                        next[idx].full = e.target.value;
                        setAbbrRows(next);
                      }}
                      placeholder={isHi ? 'पूरा नाम' : 'Full name (e.g. Good Day)'}
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setAbbrRows(abbrRows.filter((_, i) => i !== idx))}
                      className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Per-Brand Margin % */}
              <div className="space-y-2 border-t border-slate-100 pt-4">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-slate-800">
                    {isHi ? 'ब्रांड-वार मार्जिन प्रतिशत' : 'Per-Brand Margin % Overrides'}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setMarginRows([
                        ...marginRows,
                        { brandId: defaultBrandId || brands[0]?.id || '', margin: '8' },
                      ])
                    }
                    className="text-xs font-semibold text-[#17307A] hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {isHi ? 'जोड़ें' : 'Add'}
                  </button>
                </div>

                {marginRows.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <select
                      value={row.brandId}
                      onChange={(e) => {
                        const next = [...marginRows];
                        next[idx].brandId = e.target.value;
                        setMarginRows(next);
                      }}
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white"
                    >
                      <option value="">{isHi ? 'ब्रांड चुनें' : 'Select brand'}</option>
                      {brands.map((b) => (
                        <option key={b.id} value={b.id}>
                          {isHi && b.hindi_name ? b.hindi_name : b.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="200"
                      value={row.margin}
                      onChange={(e) => {
                        const next = [...marginRows];
                        next[idx].margin = e.target.value;
                        setMarginRows(next);
                      }}
                      className="w-24 px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
                    />
                    <span className="text-xs text-slate-500">%</span>
                    <button
                      type="button"
                      onClick={() => setMarginRows(marginRows.filter((_, i) => i !== idx))}
                      className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Configurable Page-Handling Rules */}
              <div className="border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAdvancedRules(!showAdvancedRules)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#17307A]"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  {isHi ? 'पृष्ठ और जांच नियम बदलें' : 'Configurable Page & Check Rules'}
                </button>

                {showAdvancedRules && (
                  <div className="mt-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {isHi ? 'पंक्ति मूल्य सहनशीलता (पैसे में)' : 'Line Math Tolerance (Paise)'}
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="1000"
                        value={rateTolerancePaise}
                        onChange={(e) => setRateTolerancePaise(e.target.value)}
                        className="w-32 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-slate-700">
                      <input
                        type="checkbox"
                        checked={repeatHeaderOnEveryPage}
                        onChange={(e) => setRepeatHeaderOnEveryPage(e.target.checked)}
                      />
                      {isHi
                        ? 'प्रत्येक पृष्ठ पर दोहराए गए कॉलम शीर्षक हटाएं'
                        : 'Expect & drop repeated column headers on every page'}
                    </label>
                    <label className="flex items-center gap-2 text-slate-700">
                      <input
                        type="checkbox"
                        checked={ignorePageSubtotals}
                        onChange={(e) => setIgnorePageSubtotals(e.target.checked)}
                      />
                      {isHi
                        ? 'पृष्ठ उप-योग और आगे ले जाए गए योग अनदेखा करें'
                        : 'Ignore per-page subtotals and carried-forward rows'}
                    </label>
                    <label className="flex items-center gap-2 text-slate-700">
                      <input
                        type="checkbox"
                        checked={deduplicateOrgDupTripCopies}
                        onChange={(e) => setDeduplicateOrgDupTripCopies(e.target.checked)}
                      />
                      {isHi
                        ? 'एक से अधिक प्रतियों की पहचान कर केवल एक आयात करें'
                        : 'Detect duplicate copies and import one'}
                    </label>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {isHi ? 'रद्द करें' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#17307A] text-white text-sm font-semibold hover:bg-[#11255e] disabled:opacity-60"
                >
                  <Save className="w-4 h-4" />
                  {saving ? (isHi ? 'सहेजा जा रहा है...' : 'Saving...') : isHi ? 'सहेजें' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <PinUnlockModal
        isOpen={pinModalOpen}
        sensitiveAction={pinSensitiveAction}
        onCancel={() => {
          setPinModalOpen(false);
          setPendingAction(null);
        }}
        onSuccess={() => {
          setPinModalOpen(false);
          const act = pendingAction;
          setPendingAction(null);
          if (act === 'SAVE') executeSave();
          else if (act === 'RESET_RULES') executeResetNeedsReviewRules();
          else loadData();
        }}
      />
    </div>
  );
}
