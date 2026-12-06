'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  FileUp,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  ArrowLeft,
  Save,
  Lock,
  Plus,
  Trash2,
  Download,
  BookmarkCheck,
  Table2,
} from 'lucide-react';
import { useTranslation } from '@/lib/i18n/context';
import { formatUnambiguousDate } from '@/lib/format-date';
import { PinUnlockModal } from '@/components/distributor/pin-unlock-modal';
import {
  DefaultBrandMode,
  NeedsReviewRuleSummary,
  NeedsReviewRulesPrompt,
  SupplierDefaultBrandSelector,
} from '@/components/distributor/supplier-default-brand-selector';
import {
  getCheckCodeLabel,
  getLineFlagLabel,
  getLineStatusLabel,
} from '@/components/distributor/inward-status-labels';
import {
  ColumnMappingField,
  LAYOUT_DISPLAY_NAMES,
  TemplateKey,
} from '@/lib/services/supplier-invoice/types';

interface SupplierOption {
  id: string;
  name: string;
  templateKey: string;
  defaultBrandId?: string | null;
  multiBrand?: boolean;
  isMultiBrand?: boolean;
  hasNeedsReviewRules?: boolean;
  prefixRules?: { needsReview?: boolean }[];
  layoutVersions?: {
    id: string;
    versionNumber: number;
    baseTemplateKey: string;
  }[];
}

interface BrandOption {
  id: string;
  name: string;
  hindi_name: string | null;
}

interface SubgroupOption {
  id: string;
  brandId: string;
  name: string;
  hindiName: string | null;
}

interface ProductOption {
  id: string;
  name: string;
  hindi_name: string | null;
  brand_id: string | null;
  subgroup_id?: string | null;
  sub_group: string | null;
  base_unit: string;
  rate_paise: number;
  cost_per_base_unit_paise: number | null;
  stock_qty: number;
  daily_max_limit: number | null;
  visible_to_retailers: boolean;
}

interface InvoiceLineReview {
  id: string;
  serialNo: number;
  supplierItemCode: string | null;
  descriptionPrinted: string;
  displayName?: string | null;
  brandId: string | null;
  brandName: string | null;
  subgroupId: string | null;
  subgroupName: string | null;
  detectedPrefix: string | null;
  subGroup: string | null;
  packSize: string | null;
  extraPackInfo?: string | null;
  packetsPerUnit: number | null;
  packetsConfirmed?: boolean;
  sourcePageNumber?: number | null;
  sourceRowIndex?: number | null;
  emptyColumnSlots?: string[];
  mrpPaise: number | null;
  hsnCode: string | null;
  batchNumber: string | null;
  quantityUnits: number;
  uom: string;
  baseUnit: string;
  quantityBase: number;
  ratePerUnitPaise: number;
  baseValuePaise: number;
  discountPaise: number;
  taxableValuePaise: number;
  sgstPercent: number;
  sgstPaise: number;
  cgstPercent: number;
  cgstPaise: number;
  igstPercent: number;
  igstPaise: number;
  taxText: string | null;
  grossValuePaise: number;
  matchedProductId: string | null;
  matchedProduct: ProductOption | null;
  lineStatus: 'MATCHED' | 'NEW_ITEM' | 'NEEDS_REVIEW' | 'SKIPPED';
  flags: string[];
  computedCostPerBaseUnitPaise: number | null;
  suggestedPtrPaise: number | null;
  targetPtrPaise: number | null;
  targetVisibleToRetailers: boolean;
  targetDailyMaxLimit: number | null;
}

interface CheckItem {
  code: string;
  severity: 'ERROR' | 'WARNING';
  blocking: boolean;
  lineSerialNo?: number;
  messageEn: string;
  messageHi: string;
  acknowledged?: boolean;
}

interface InvoiceReviewData {
  id: string;
  supplierId: string;
  supplier: {
    id: string;
    name: string;
    defaultBrandId?: string | null;
    multiBrand?: boolean;
    isMultiBrand?: boolean;
    hasNeedsReviewRules?: boolean;
    templateKey: string;
  };
  referenceNumber: string;
  invoiceDate: string;
  printedTableTotalPaise: number | null;
  printedTotalQuantity?: number | null;
  detectedLayoutKey?: string | null;
  legacyBrandModelWarning?: boolean;
  status: 'DRAFT' | 'COMMITTED' | 'REVERSED';
  duplicateCopiesDetected: boolean;
  copiesCount: number;
  checks: {
    items: CheckItem[];
    hasBlockingErrors: boolean;
    allErrorsAcknowledged: boolean;
    matchedRequiredColumns?: number;
    totalRequiredColumns?: number;
  };
  groupSummary: { groupName: string; quantityUnits: number }[];
  ignoredEmptyRowsCount?: number;
  ignoredRows?: {
    pageNumber: number;
    rowIndex: number;
    serialNo: number | null;
    reason: string;
    explained: boolean;
    maskedShape: string;
    emptyColumnSlots?: string[];
  }[];
  lines: InvoiceLineReview[];
}

interface ManualRowInput {
  supplierItemCode: string;
  description: string;
  quantity: string;
  uom: string;
  packetsPerUnit: string;
  mrpRupees: string;
  rateRupees: string;
}

const MAPPING_FIELD_CHOICES: { value: ColumnMappingField; en: string; hi: string }[] = [
  { value: 'ignore', en: 'Ignore', hi: 'अनदेखा करें' },
  { value: 'description', en: 'Description', hi: 'विवरण' },
  { value: 'supplierItemCode', en: 'Item code', hi: 'आइटम कोड' },
  { value: 'quantity', en: 'Quantity', hi: 'मात्रा' },
  { value: 'uom', en: 'Unit', hi: 'इकाई' },
  { value: 'rate', en: 'Rate', hi: 'दर' },
  { value: 'mrp', en: 'MRP', hi: 'अधिकतम मूल्य' },
  { value: 'packetsPerUnit', en: 'Packets per unit', hi: 'पैकेट प्रति इकाई' },
  { value: 'baseValue', en: 'Base value', hi: 'आधार मूल्य' },
  { value: 'grossValue', en: 'Total', hi: 'कुल मूल्य' },
];

export default function InwardImportWizard({
  initialInvoiceId,
  initialSuppliers = [],
  initialBrands = [],
  onCommitted,
}: {
  initialInvoiceId?: string;
  initialSuppliers?: SupplierOption[];
  initialBrands?: BrandOption[];
  onCommitted?: (invoiceId: string) => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { language } = useTranslation();
  const isHi = language === 'hi';

  const getLayoutLabel = (key: string | null | undefined) => {
    const entry = LAYOUT_DISPLAY_NAMES[(key || 'LAYOUT_A_EXPLICIT') as TemplateKey];
    if (!entry) return key || 'Britannia style';
    return isHi ? entry.hi : entry.en;
  };

  // Step 1: Upload + Auto-detect state
  const [suppliers, setSuppliers] = useState<SupplierOption[]>(initialSuppliers);
  const [wizardBrands, setWizardBrands] = useState<BrandOption[]>(initialBrands);
  const [suppliersLoading, setSuppliersLoading] = useState(initialSuppliers.length === 0);
  const [suppliersError, setSuppliersError] = useState<string | null>(null);
  const [supplierId, setSupplierId] = useState(() => searchParams.get('supplierId') || '');
  const [templateOverride, setTemplateOverride] = useState<string>('AUTO');
  const [parsedDetectionResult, setParsedDetectionResult] = useState<{
    layoutKey: TemplateKey;
    matchedRequired: number;
    totalRequired: number;
  } | null>(null);
  const [inlineBrandMode, setInlineBrandMode] = useState<DefaultBrandMode>('SAME_AS_SUPPLIER');
  const [inlineSameBrandName, setInlineSameBrandName] = useState('');
  const [inlineBrandId, setInlineBrandId] = useState('');
  const [inlineNewBrandName, setInlineNewBrandName] = useState('');
  const [savingInlineBrand, setSavingInlineBrand] = useState(false);
  const [inlineNeedsReviewRules, setInlineNeedsReviewRules] = useState<NeedsReviewRuleSummary[]>([]);
  const [inlineNeedsReviewSupplier, setInlineNeedsReviewSupplier] = useState<{ id: string; name: string } | null>(null);
  const [pendingInlineAction, setPendingInlineAction] = useState<'SAVE_BRAND' | 'RESET_RULES' | null>(null);

  const [referenceNumber, setReferenceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  // Manual Entry Fallback State (C7)
  const [showManualFallback, setShowManualFallback] = useState(false);
  const [manualRows, setManualRows] = useState<ManualRowInput[]>([
    {
      supplierItemCode: '',
      description: '',
      quantity: '1',
      uom: 'CARTON',
      packetsPerUnit: '24',
      mrpRupees: '',
      rateRupees: '',
    },
  ]);
  const [submittingManual, setSubmittingManual] = useState(false);

  // Step 2: Unified Column Mapping Screen State (C2 & C3)
  const [needsColumnMapping, setNeedsColumnMapping] = useState(false);
  const [mappingReason, setMappingReason] = useState<string | null>(null);
  const [mappingBaseTemplate, setMappingBaseTemplate] = useState<TemplateKey>('LAYOUT_A_EXPLICIT');
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [rawTableRows, setRawTableRows] = useState<string[][]>([]);
  const [colFieldByIndex, setColFieldByIndex] = useState<Record<number, ColumnMappingField>>({});
  const [mappingPreview, setMappingPreview] = useState<{
    lineCount: number;
    printedTableTotalPaise: number | null;
    lines: any[];
    checks: { items: CheckItem[]; hasBlockingErrors: boolean };
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Step 3: Review Grid State
  const [invoiceId, setInvoiceId] = useState<string | null>(initialInvoiceId || null);
  const [reviewData, setReviewData] = useState<InvoiceReviewData | null>(null);
  const [brands, setBrands] = useState<BrandOption[]>([]);
  const [subgroups, setSubgroups] = useState<SubgroupOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [loadingReview, setLoadingReview] = useState(false);
  const [lineFilter, setLineFilter] = useState<'ALL' | 'NEEDS_REVIEW' | 'NEW_ITEM' | 'MATCHED' | 'SKIPPED'>('ALL');
  const [ackCodes, setAckCodes] = useState<Set<string>>(new Set());
  const [savingLineId, setSavingLineId] = useState<string | null>(null);
  const [rememberedLineIds, setRememberedLineIds] = useState<Set<string>>(new Set());
  const [customBaseUnitOpen, setCustomBaseUnitOpen] = useState<Record<string, boolean>>({});
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinPurpose, setPinPurpose] = useState<'COMMIT' | 'LOAD_SUPPLIERS' | 'INLINE_BRAND'>('COMMIT');
  const [pinSensitiveAction, setPinSensitiveAction] = useState(true);
  const [committedSuccess, setCommittedSuccess] = useState(false);

  // A7 Discard modal from Review Grid
  const [discardModalOpen, setDiscardModalOpen] = useState(false);
  const [discardReason, setDiscardReason] = useState('');
  const [discarding, setDiscarding] = useState(false);

  // Load Suppliers (A4 fix: handle 423 PIN lock cleanly + show errors)
  const loadSuppliers = useCallback(async () => {
    if (suppliers.length === 0) {
      setSuppliersLoading(true);
    }
    setSuppliersError(null);
    try {
      const res = await fetch('/api/distributor/suppliers');
      const data = await res.json();
      if (res.status === 423 || data?.requiresPinVerification) {
        setPinPurpose('LOAD_SUPPLIERS');
        setPinSensitiveAction(false);
        setPinModalOpen(true);
        return;
      }
      if (!res.ok) {
        setSuppliersError(
          data.error || (isHi ? 'सप्लायर सूची लोड नहीं हो सकी।' : 'Could not load suppliers.')
        );
        return;
      }
      const list: SupplierOption[] = data.suppliers || [];
      setSuppliers(list);
      setWizardBrands(data.brands || []);
      const paramSup = searchParams.get('supplierId');
      if (paramSup && list.some((s) => s.id === paramSup)) {
        setSupplierId(paramSup);
      } else if (supplierId && !list.some((s) => s.id === supplierId)) {
        setSupplierId('');
      }
    } catch {
      setSuppliersError(isHi ? 'सप्लायर लोड करने में नेटवर्क त्रुटि।' : 'Network error loading suppliers.');
    } finally {
      setSuppliersLoading(false);
    }
  }, [isHi, searchParams, supplierId, suppliers.length]);

  useEffect(() => {
    if (!initialInvoiceId) {
      loadSuppliers();
    }
  }, [initialInvoiceId]);

  const loadReviewInvoice = async (id: string) => {
    setLoadingReview(true);
    try {
      const res = await fetch(`/api/distributor/supplier-invoices/${id}`);
      const data = await res.json();
      if (res.status === 423 || data?.requiresPinVerification) {
        setPinPurpose('LOAD_SUPPLIERS');
        setPinSensitiveAction(false);
        setPinModalOpen(true);
        return;
      }
      if (res.ok && data.invoice) {
        setReviewData(data.invoice);
        setBrands(data.brands || []);
        setSubgroups(data.subgroups || []);
        setProducts(data.products || []);
        const acked = new Set<string>();
        for (const item of data.invoice.checks?.items || []) {
          if (item.acknowledged) acked.add(item.code);
        }
        setAckCodes(acked);
      }
    } finally {
      setLoadingReview(false);
    }
  };

  useEffect(() => {
    if (invoiceId) {
      loadReviewInvoice(invoiceId);
    }
  }, [invoiceId]);

  const guessFieldForHeader = (header: string): ColumnMappingField => {
    const h = header.toLowerCase();
    if (/desc|particular|item\s*name|product\s*name/.test(h)) return 'description';
    if (/code|sku/.test(h)) return 'supplierItemCode';
    if (/pkt|packet/.test(h)) return 'packetsPerUnit';
    if (/\bmrp\b/.test(h)) return 'mrp';
    if (/qty|quantity/.test(h)) return 'quantity';
    if (/\buom\b|\bunit\b/.test(h) && !/rate|price|pkt/.test(h)) return 'uom';
    if (/rate|unit\s*price|\bprice\b/.test(h)) return 'rate';
    if (/base\s*val|basic/.test(h)) return 'baseValue';
    if (/gross|net\s*amt|^total/.test(h)) return 'grossValue';
    return 'ignore';
  };

  const buildSavedLayoutMapPayload = () => {
    const headerMap: Record<string, ColumnMappingField> = {};
    rawHeaders.forEach((h, idx) => {
      const norm = h
        .replace(/[\r\n]+/g, ' ')
        .toLowerCase()
        .replace(/[^a-z0-9%\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      headerMap[norm] = colFieldByIndex[idx] || 'ignore';
    });
    return {
      baseTemplateKey: mappingBaseTemplate,
      indexMap: colFieldByIndex,
      headerMap,
    };
  };

  const submitParse = async (opts: { previewOnly?: boolean; saveMapping?: boolean } = {}) => {
    if (!supplierId || !selectedFile || !referenceNumber.trim()) {
      setParseError(
        isHi
          ? 'सप्लायर, संदर्भ संख्या और फ़ाइल चुनना आवश्यक है।'
          : 'Select a supplier, enter invoice reference number, and attach a file.'
      );
      return;
    }

    if (opts.previewOnly) setPreviewLoading(true);
    else setParsing(true);
    setParseError(null);

    try {
      const fd = new FormData();
      fd.append('supplierId', supplierId);
      fd.append('templateKey', templateOverride);
      fd.append('referenceNumber', referenceNumber.trim());
      fd.append('invoiceDate', invoiceDate);
      fd.append('file', selectedFile);

      if (needsColumnMapping) {
        fd.append('columnMapJson', JSON.stringify(buildSavedLayoutMapPayload()));
        fd.append('rawHeadersJson', JSON.stringify(rawHeaders));
        fd.append('saveColumnMap', opts.saveMapping ? 'true' : 'false');
        if (opts.previewOnly) fd.append('previewOnly', 'true');
      }

      const res = await fetch('/api/distributor/supplier-invoices/parse', {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();

      if (res.status === 423 || data?.requiresPinVerification) {
        setPinPurpose('LOAD_SUPPLIERS');
        setPinSensitiveAction(false);
        setPinModalOpen(true);
        return;
      }

      if (!res.ok) {
        if (data?.code === 'TABLE_NOT_FOUND') {
          setShowManualFallback(true);
          setParseError(
            isHi
              ? 'इस पीडीएफ में तालिका शीर्षक नहीं मिला। नीचे मैन्युअल प्रविष्टि करें या सीएसवी टेम्पलेट डाउनलोड करके अपलोड करें।'
              : 'Could not locate the invoice table header in this file. Enter items manually below or download the CSV template fallback.'
          );
        } else {
          setParseError(data.error || (isHi ? 'बिल पढ़ने में विफल।' : 'Failed to parse invoice.'));
        }
        return;
      }

      if (opts.previewOnly) {
        if (data.detectedLayoutKey) {
          setParsedDetectionResult({
            layoutKey: data.detectedLayoutKey as TemplateKey,
            matchedRequired: Number(data.matchedRequiredColumns ?? 3),
            totalRequired: Number(data.totalRequiredColumns ?? 3),
          });
        }
        setMappingPreview({
          lineCount: data.lineCount || 0,
          printedTableTotalPaise: data.printedTableTotalPaise ?? null,
          lines: data.lines || [],
          checks: data.checks || { items: [], hasBlockingErrors: false },
        });
        return;
      }

      if (data.needsColumnMapping) {
        const hdrs: string[] = data.rawHeaders || data.availableHeaders || [];
        const rows: string[][] = data.rawTableRows || [];
        const initIdxMap: Record<number, ColumnMappingField> = {};
        hdrs.forEach((h, idx) => {
          initIdxMap[idx] = guessFieldForHeader(h);
        });
        setRawHeaders(hdrs);
        setRawTableRows(rows.slice(0, 10));
        setColFieldByIndex(initIdxMap);
        setMappingBaseTemplate((data.detectedLayoutKey as TemplateKey) || 'LAYOUT_A_EXPLICIT');
        if (data.detectedLayoutKey) {
          setParsedDetectionResult({
            layoutKey: data.detectedLayoutKey as TemplateKey,
            matchedRequired: Number(data.matchedRequiredColumns ?? 0),
            totalRequired: Number(data.totalRequiredColumns ?? 3),
          });
        }
        setMappingReason(data.reason || (isHi ? 'इस फ़ाइल के कॉलम बदल गए हैं।' : "This file's columns have changed."));
        setMappingPreview(null);
        setNeedsColumnMapping(true);
        return;
      }

      if (data.detectedLayoutKey) {
        setParsedDetectionResult({
          layoutKey: data.detectedLayoutKey as TemplateKey,
          matchedRequired: Number(data.matchedRequiredColumns ?? 3),
          totalRequired: Number(data.totalRequiredColumns ?? 3),
        });
      }
      setNeedsColumnMapping(false);
      setMappingPreview(null);
      setInvoiceId(data.invoiceId);
    } catch {
      setParseError(isHi ? 'अपलोड के दौरान नेटवर्क त्रुटि।' : 'Network error during upload.');
    } finally {
      setParsing(false);
      setPreviewLoading(false);
    }
  };

  const handleSubmitManualFallback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierId || !referenceNumber.trim()) {
      setParseError(
        isHi ? 'सप्लायर और संदर्भ संख्या भरें।' : 'Select supplier and enter reference number first.'
      );
      return;
    }
    setSubmittingManual(true);
    setParseError(null);
    try {
      const res = await fetch('/api/distributor/supplier-invoices/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierId,
          referenceNumber: referenceNumber.trim(),
          invoiceDate,
          lines: manualRows.map((r) => ({
            supplierItemCode: r.supplierItemCode,
            description: r.description,
            quantity: Number(r.quantity) || 0,
            uom: r.uom || 'CARTON',
            packetsPerUnit: Number(r.packetsPerUnit) || 1,
            mrpRupees: Number(r.mrpRupees) || 0,
            rateRupees: Number(r.rateRupees) || 0,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setParseError(data.error || 'Failed to save manual entry.');
        return;
      }
      setShowManualFallback(false);
      setInvoiceId(data.invoiceId);
    } catch {
      setParseError(isHi ? 'नेटवर्क त्रुटि।' : 'Network error submitting manual entry.');
    } finally {
      setSubmittingManual(false);
    }
  };

  const patchLine = async (lineId: string, body: Record<string, any>) => {
    if (!invoiceId) return;
    setSavingLineId(lineId);
    setCommitError(null);
    try {
      const res = await fetch(`/api/distributor/supplier-invoices/${invoiceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineId, ...body }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCommitError(data.error || (isHi ? 'पंक्ति अपडेट नहीं हुई।' : 'Failed to update line.'));
        return;
      }
      if (body.rememberPrefix) {
        setRememberedLineIds((prev) => new Set(prev).add(lineId));
      }
      await loadReviewInvoice(invoiceId);
    } catch {
      setCommitError(isHi ? 'नेटवर्क त्रुटि।' : 'Network error updating line.');
    } finally {
      setSavingLineId(null);
    }
  };

  const handleToggleCheckAck = async (code: string, checked: boolean) => {
    const next = new Set(ackCodes);
    if (checked) next.add(code);
    else next.delete(code);
    setAckCodes(next);

    if (invoiceId) {
      await fetch(`/api/distributor/supplier-invoices/${invoiceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acknowledgedErrorCodes: Array.from(next) }),
      });
    }
  };

  const executeCommit = async () => {
    if (!invoiceId) return;
    setCommitting(true);
    setCommitError(null);
    try {
      const res = await fetch(`/api/distributor/supplier-invoices/${invoiceId}/commit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acknowledgedErrorCodes: Array.from(ackCodes) }),
      });
      const data = await res.json();
      if (
        res.status === 423 ||
        data.requiresPinVerification ||
        data.code === 'PIN_REQUIRED_FOR_SENSITIVE_ACTION'
      ) {
        setPinPurpose('COMMIT');
        setPinSensitiveAction(true);
        setPinModalOpen(true);
        return;
      }
      if (!res.ok) {
        setCommitError(data.error || (isHi ? 'बिल कमिट नहीं हो सका।' : 'Failed to commit invoice.'));
        return;
      }
      setCommittedSuccess(true);
      if (onCommitted) {
        onCommitted(invoiceId);
      } else {
        router.push(`/d/inward/${invoiceId}`);
      }
    } catch {
      setCommitError(isHi ? 'नेटवर्क त्रुटि।' : 'Network error committing invoice.');
    } finally {
      setCommitting(false);
    }
  };

  const handleDiscardDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceId) return;
    setDiscarding(true);
    try {
      const res = await fetch(`/api/distributor/supplier-invoices/${invoiceId}/discard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: discardReason.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCommitError(data.error || 'Could not discard draft.');
        setDiscardModalOpen(false);
        return;
      }
      router.push('/d/inward');
    } finally {
      setDiscarding(false);
    }
  };

  const blockingChecks = useMemo(
    () => (reviewData?.checks?.items || []).filter((c) => c.blocking && c.code !== 'BRAND_NEEDS_REVIEW'),
    [reviewData]
  );

  const visibleCheckItems = useMemo(
    () => (reviewData?.checks?.items || []).filter((c) => c.code !== 'BRAND_NEEDS_REVIEW'),
    [reviewData]
  );

  const commitBlockReasons = useMemo(() => {
    if (!reviewData) return [] as string[];
    const reasons: string[] = [];
    if (reviewData.legacyBrandModelWarning) {
      reasons.push(
        isHi
          ? 'ब्रांड नियम बदले — इस ड्राफ्ट को हटाएं या दोबारा आयात करें'
          : 'Brand rules changed — discard or re-import this draft'
      );
    }
    const unexplained = (reviewData.ignoredRows || []).some((r) => !r.explained);
    if (unexplained && !ackCodes.has('UNEXPLAINED_EMPTY_ROW')) {
      reasons.push(
        isHi
          ? 'तालिका में अस्पष्ट खाली पंक्ति मिली — पुष्टि या ड्राफ्ट रद्द करें'
          : 'Unexplained empty/fragment row found in table — review or acknowledge before commit'
      );
    }
    const unackedChecks = blockingChecks.filter((c) => !ackCodes.has(c.code));
    for (const c of unackedChecks) {
      reasons.push(getCheckCodeLabel(c.code, isHi));
    }
    const unconfirmedCartons = reviewData.lines.filter(
      (l) =>
        l.lineStatus !== 'SKIPPED' &&
        /\b(carton|box|cbb|case|bundle|bag)\b/i.test(l.uom) &&
        (l.packetsPerUnit ?? 1) === 1 &&
        !l.packetsConfirmed
    );
    if (unconfirmedCartons.length > 0) {
      reasons.push(
        isHi
          ? `${unconfirmedCartons.length} कार्टन पंक्तियों में प्रति कार्टन 1 पैकेट की पुष्टि लंबित`
          : `${unconfirmedCartons.length} carton row(s) with 1 unit/carton require confirmation`
      );
    }
    const missingBrandRows = reviewData.lines.filter(
      (l) => l.lineStatus !== 'SKIPPED' && !l.brandId
    );
    if (missingBrandRows.length > 0) {
      reasons.push(
        isHi
          ? `${missingBrandRows.length} पंक्तियों में ब्रांड चुनना आवश्यक`
          : `${missingBrandRows.length} row(s) require a Brand before commit`
      );
    }
    const newMissingSg = reviewData.lines.filter(
      (l) =>
        l.lineStatus !== 'SKIPPED' &&
        !l.matchedProductId &&
        !(l.subgroupId || (l.subGroup && l.subGroup.trim()))
    );
    if (newMissingSg.length > 0) {
      reasons.push(
        isHi
          ? `${newMissingSg.length} नए आइटम में उत्पाद समूह चुनना आवश्यक`
          : `${newMissingSg.length} new item row(s) require Subgroup`
      );
    }
    return Array.from(new Set(reasons));
  }, [blockingChecks, ackCodes, reviewData, isHi]);

  const allBlockingAcked = useMemo(() => {
    if (!reviewData) return false;
    return commitBlockReasons.length === 0;
  }, [commitBlockReasons, reviewData]);

  const filteredLines = useMemo(() => {
    if (!reviewData) return [];
    if (lineFilter === 'ALL') return reviewData.lines;
    return reviewData.lines.filter((l) => l.lineStatus === lineFilter);
  }, [reviewData, lineFilter]);

  const formatMoney = (paise: number | null | undefined) =>
    paise === null || paise === undefined
      ? '—'
      : `₹${(paise / 100).toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;

  const describeFlag = (flag: string) => getLineFlagLabel(flag, isHi);

  const formatPlainUom = (uom: string, qty: number, hi: boolean) => {
    const norm = uom.toLowerCase().trim();
    if (norm === 'cbb' || norm === 'carton') {
      return hi ? 'कार्टन' : qty === 1 ? 'carton' : 'cartons';
    }
    if (norm === 'box') return hi ? 'बॉक्स' : qty === 1 ? 'box' : 'boxes';
    if (norm === 'bag') return hi ? 'बोरी' : qty === 1 ? 'bag' : 'bags';
    if (norm === 'case') return hi ? 'केस' : qty === 1 ? 'case' : 'cases';
    if (norm === 'bundle') return hi ? 'बंडल' : qty === 1 ? 'bundle' : 'bundles';
    return hi ? 'इकाई' : norm;
  };

  const formatPlainBaseUnit = (base: string, qty: number, hi: boolean) => {
    const norm = (base || 'packet').toLowerCase().trim();
    if (norm === 'packet' || norm === 'pkt') return hi ? 'पैकेट' : qty === 1 ? 'packet' : 'packets';
    if (norm === 'jar') return hi ? 'जार' : qty === 1 ? 'jar' : 'jars';
    if (norm === 'piece' || norm === 'pc' || norm === 'pcs') return hi ? 'पीस' : qty === 1 ? 'piece' : 'pieces';
    if (norm === 'pouch') return hi ? 'पाउच' : qty === 1 ? 'pouch' : 'pouches';
    if (norm === 'bottle') return hi ? 'बोतल' : qty === 1 ? 'bottle' : 'bottles';
    if (norm === 'tin') return hi ? 'टिन' : qty === 1 ? 'tin' : 'tins';
    if (norm === 'box') return hi ? 'बॉक्स' : qty === 1 ? 'box' : 'boxes';
    return norm;
  };

  const describeIgnoredReason = (reason: string, hi: boolean) => {
    if (reason === 'SPLIT_ROW_FRAGMENT') return hi ? 'टूटी पंक्ति का अंश' : 'Split-row fragment';
    if (reason === 'PAGE_BREAK_ARTIFACT') return hi ? 'पृष्ठ विभाजन पंक्ति' : 'Page-break artifact';
    if (reason === 'EMPTY_ROW') return hi ? 'खाली पंक्ति' : 'Empty row';
    if (reason === 'UNEXPLAINED') return hi ? 'अस्पष्ट पंक्ति' : 'Unexplained fragment';
    return hi ? 'गैर-आइटम पंक्ति' : 'Non-item row';
  };

  const formatExtraPackInfo = (info: string, hi: boolean) => {
    const m = info.match(/^(\d+)\s*pc\s+per\s+jar$/i);
    if (m && hi) return `प्रति जार ${m[1]} पीस`;
    return info;
  };

  // RENDER STEP 3: REVIEW GRID
  if (invoiceId && loadingReview && !reviewData) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-600 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-[#17307A]" />
        {isHi ? 'बिल समीक्षा तैयार हो रही है...' : 'Loading invoice review...'}
      </div>
    );
  }

  if (invoiceId && reviewData) {
    const countNeedsReview = reviewData.lines.filter((l) => l.lineStatus === 'NEEDS_REVIEW').length;
    const countNew = reviewData.lines.filter((l) => l.lineStatus === 'NEW_ITEM').length;
    const countMatched = reviewData.lines.filter((l) => l.lineStatus === 'MATCHED').length;
    const countSkipped = reviewData.lines.filter((l) => l.lineStatus === 'SKIPPED').length;
    const hasWrongLayout = reviewData.checks.items.some((c) => c.code === 'WRONG_LAYOUT_SUSPECTED');
    const layoutMismatchCheck = reviewData.checks.items.find((c) => c.code === 'LAYOUT_MISMATCH');
    const duplicateWarning = reviewData.checks.items.find(
      (c) => c.code === 'DUPLICATE_REFERENCE' || c.code === 'DUPLICATE_FINGERPRINT'
    );
    const totalQtyUnits = reviewData.lines.reduce((acc, l) => acc + l.quantityUnits, 0);
    const detectedKeyForReview =
      reviewData.detectedLayoutKey || parsedDetectionResult?.layoutKey || null;
    const matchedReqCount =
      reviewData.checks?.matchedRequiredColumns ??
      parsedDetectionResult?.matchedRequired ??
      3;
    const totalReqCount =
      reviewData.checks?.totalRequiredColumns ??
      parsedDetectionResult?.totalRequired ??
      3;

    return (
      <div className="space-y-5 max-w-7xl mx-auto">
        {/* Top bar */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <Link
              href="/d/inward"
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-[#17307A] mb-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {isHi ? 'सभी आवक बिल' : 'All Inward Invoices'}
            </Link>
            <h1 className="text-xl sm:text-2xl font-bold text-[#17307A]">
              {reviewData.supplier.name} — {reviewData.referenceNumber}
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              {formatUnambiguousDate(reviewData.invoiceDate, language)} •{' '}
              {reviewData.lines.length} {isHi ? 'पंक्तियाँ' : 'lines'} ({totalQtyUnits}{' '}
              {isHi ? 'इकाइयाँ' : 'units'}) •{' '}
              {isHi ? 'तालिका योग:' : 'Printed Total:'}{' '}
              {reviewData.printedTableTotalPaise === null ? (
                <strong className="text-amber-700">
                  {isHi ? 'कुल योग अनुपस्थित' : 'Total not found'}
                </strong>
              ) : (
                <strong>{formatMoney(reviewData.printedTableTotalPaise)}</strong>
              )}
              {reviewData.printedTotalQuantity ? (
                <>
                  {' '}
                  • {isHi ? 'कुल मात्रा:' : 'Total Qty:'}{' '}
                  <strong>{reviewData.printedTotalQuantity}</strong>
                </>
              ) : null}
            </p>
            {detectedKeyForReview && (
              <p className="text-xs font-semibold text-[#17307A] mt-1">
                {(() => {
                  const lbl = getLayoutLabel(detectedKeyForReview);
                  return isHi
                    ? `पहचाना गया: ${lbl} (${totalReqCount} में से ${matchedReqCount} आवश्यक कॉलम शीर्षक मिले)`
                    : `Detected: ${lbl} (${matchedReqCount} of ${totalReqCount} required column headings matched)`;
                })()}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {reviewData.status === 'DRAFT' && (
              <button
                type="button"
                onClick={() => {
                  setDiscardReason('');
                  setDiscardModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-red-200 text-red-600 bg-white text-xs sm:text-sm font-semibold hover:bg-red-50"
              >
                <Trash2 className="w-4 h-4" />
                {isHi ? 'ड्राफ्ट हटाएं' : 'Discard draft'}
              </button>
            )}
            <button
              type="button"
              disabled={committing || !allBlockingAcked}
              onClick={executeCommit}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#F58220] text-white text-sm font-bold hover:bg-[#e07314] disabled:opacity-50 shadow-sm"
            >
              {committing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {isHi ? 'स्टॉक में कमिट करें' : 'Commit to Inventory'}
            </button>
          </div>
        </div>

        {/* Review Prefix Rules Banner */}
        {reviewData.supplier.hasNeedsReviewRules && (
          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {isHi ? 'ब्रांड नियमों की समीक्षा आवश्यक है' : 'Brand rules need review'}
              </span>
            </div>
            <Link
              href="/d/suppliers"
              className="text-xs font-bold text-[#17307A] hover:underline"
            >
              {isHi ? 'सप्लायर नियम खोलें' : 'Review on Supplier Page'}
            </Link>
          </div>
        )}

        {/* Layout Mismatch Confirmation Banner */}
        {layoutMismatchCheck && (
          <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-400 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs sm:text-sm">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">
                  {isHi ? 'लेआउट अंतर चेतावनी' : 'Layout Mismatch Warning'}
                </div>
                <p className="mt-0.5">
                  {isHi ? layoutMismatchCheck.messageHi : layoutMismatchCheck.messageEn}
                </p>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-xs font-bold cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={ackCodes.has('LAYOUT_MISMATCH')}
                onChange={(e) => handleToggleCheckAck('LAYOUT_MISMATCH', e.target.checked)}
              />
              {isHi ? 'लेआउट परिवर्तन की पुष्टि करें' : 'Confirm layout mismatch'}
            </label>
          </div>
        )}

        {/* B8 Pre-change Draft Warning */}
        {reviewData.legacyBrandModelWarning && (
          <div className="p-4 rounded-2xl bg-red-50 border-2 border-red-300 text-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-sm font-bold">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <span>
                {isHi
                  ? 'ब्रांड नियम बदल गए हैं, कमिट करने से पहले समीक्षा करें या दोबारा आयात करें।'
                  : 'Brand rules changed, review before commit — legacy drafts must be discarded or re-imported.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDiscardModalOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 shrink-0"
            >
              {isHi ? 'पुराना ड्राफ्ट हटाएं' : 'Discard Draft'}
            </button>
          </div>
        )}

        {/* A2 Wrong-Layout Red Banner */}
        {hasWrongLayout && (
          <div className="p-4 rounded-2xl bg-red-600 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
            <div className="flex items-start gap-2.5 text-sm font-bold">
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <div>
                  {isHi
                    ? 'यह फ़ाइल किसी अन्य लेआउट का उपयोग कर सकती है'
                    : 'This file may use a different layout'}
                </div>
                <p className="text-xs font-normal opacity-90 mt-0.5">
                  {isHi
                    ? '30% से अधिक पंक्तियाँ जांच में विफल रहीं या कुल योग मेल नहीं खाया। लेआउट बदलें या प्रत्येक जांच की पुष्टि करें।'
                    : 'More than 30% of lines failed checks or totals mismatched. Change layout or acknowledge each check below.'}
                </p>
              </div>
            </div>
            {selectedFile && (
              <button
                type="button"
                onClick={() => {
                  setInvoiceId(null);
                  setReviewData(null);
                }}
                className="px-3.5 py-2 rounded-xl bg-white text-red-700 text-xs font-bold hover:bg-red-50 shrink-0"
              >
                {isHi ? 'लेआउट बदलें' : 'Change Layout'}
              </button>
            )}
          </div>
        )}

        {/* A6 Duplicate Detection Visible Warning */}
        {duplicateWarning && (
          <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 text-amber-900 text-sm flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">
                {isHi ? 'डुप्लिकेट बिल चेतावनी' : 'Duplicate Invoice Warning'}
              </div>
              <div className="text-xs mt-0.5">
                {isHi ? duplicateWarning.messageHi : duplicateWarning.messageEn}
              </div>
            </div>
          </div>
        )}

        {reviewData.duplicateCopiesDetected && (
          <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-[#17307A] text-sm flex items-center gap-2">
            <Copy className="w-4 h-4 shrink-0" />
            <span>
              {isHi
                ? `इस फ़ाइल में ${reviewData.copiesCount} प्रतियां मिलीं, केवल एक प्रति आयात की जा रही है।`
                : `Duplicate copies detected (${reviewData.copiesCount} copies), importing one copy only.`}
            </span>
          </div>
        )}

        {(reviewData.ignoredEmptyRowsCount ?? 0) > 0 && (
          <div className="p-3.5 rounded-xl bg-slate-100 border border-slate-300 text-slate-800 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold">
              {isHi
                ? `${reviewData.ignoredEmptyRowsCount} खाली पंक्ति अनदेखी की गई`
                : `${reviewData.ignoredEmptyRowsCount} empty ${
                    reviewData.ignoredEmptyRowsCount === 1 ? 'row' : 'rows'
                  } ignored`}
            </div>
            {Array.isArray(reviewData.ignoredRows) && reviewData.ignoredRows.length > 0 && (
              <div className="text-xs text-slate-600 flex flex-wrap gap-1.5">
                {reviewData.ignoredRows
                  .filter((r) => r.reason !== 'SUBTOTAL_OR_CF')
                  .map((r, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded bg-white border border-slate-200"
                    >
                      {isHi ? `पृष्ठ ${r.pageNumber}` : `Page ${r.pageNumber}`}:{' '}
                      {describeIgnoredReason(r.reason, isHi)}
                    </span>
                  ))}
              </div>
            )}
          </div>
        )}

        {commitBlockReasons.length > 0 && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
            <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <div>
              <span className="font-bold">
                {isHi ? 'कमिट अवरुद्ध:' : 'Commit locked:'}{' '}
              </span>
              <span>{commitBlockReasons.join(' • ')}</span>
            </div>
          </div>
        )}

        {commitError && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{commitError}</span>
          </div>
        )}

        {/* Pre-commit Checks Panel */}
        {visibleCheckItems.length > 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 shadow-sm">
            <div className="text-sm font-bold text-[#17307A] flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#F58220]" />
              {isHi ? 'आवक बिल सत्यापन जांच' : 'Pre-Commit Checks'}
            </div>
            <div className="space-y-2">
              {visibleCheckItems.map((chk, idx) => (
                <div
                  key={`${chk.code}-${idx}`}
                  className={`p-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                    chk.severity === 'ERROR'
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <div>
                    <span className="font-bold mr-1.5" title={chk.code}>
                      {getCheckCodeLabel(chk.code, isHi)}:
                    </span>
                    <span>{isHi ? chk.messageHi : chk.messageEn}</span>
                  </div>
                  {chk.blocking && (
                    <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={ackCodes.has(chk.code)}
                        onChange={(e) => handleToggleCheckAck(chk.code, e.target.checked)}
                      />
                      {isHi ? 'स्वीकार करें' : 'Acknowledge check'}
                    </label>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Filter Bar */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap gap-1.5">
          {[
            { key: 'ALL', en: `All (${reviewData.lines.length})`, hi: `सभी (${reviewData.lines.length})` },
            { key: 'NEEDS_REVIEW', en: `Needs Review (${countNeedsReview})`, hi: `समीक्षा (${countNeedsReview})` },
            { key: 'NEW_ITEM', en: `New Items (${countNew})`, hi: `नए आइटम (${countNew})` },
            { key: 'MATCHED', en: `Matched (${countMatched})`, hi: `मिलान (${countMatched})` },
            { key: 'SKIPPED', en: `Skipped (${countSkipped})`, hi: `छोड़े गए (${countSkipped})` },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setLineFilter(tab.key as any)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                lineFilter === tab.key
                  ? 'bg-[#17307A] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {isHi ? tab.hi : tab.en}
            </button>
          ))}
        </div>

        {/* Review Lines Grid */}
        <div className="space-y-3">
          {filteredLines.map((line) => {
            const pkts = line.packetsPerUnit || 1;
            const unitCostFormatted = formatMoney(line.ratePerUnitPaise);
            const baseCostFormatted = formatMoney(line.computedCostPerBaseUnitPaise);
            const uomDisplay = (line.uom || 'UNIT').trim();
            const baseResultWord = formatPlainBaseUnit(line.baseUnit, line.quantityBase, isHi);
            const baseSingularWord = formatPlainBaseUnit(line.baseUnit, 1, isHi);
            const totalUnitsText = `${line.quantityUnits} ${uomDisplay} × ${pkts} = ${line.quantityBase.toLocaleString(
              'en-IN'
            )} ${baseResultWord}`;
            const costPerBaseLabel = isHi
              ? `प्रति ${baseSingularWord} लागत:`
              : `Cost per ${baseSingularWord}:`;
            const isKnownBaseUnit = ['packet', 'jar', 'piece'].includes(
              (line.baseUnit || 'packet').toLowerCase().trim()
            );
            const showCustomBaseInput =
              Boolean(customBaseUnitOpen[line.id]) || !isKnownBaseUnit;
            const hasPtr = Boolean(line.targetPtrPaise && line.targetPtrPaise > 0);
            const hasSubgroup = Boolean(line.subgroupId || (line.subGroup && line.subGroup.trim()));
            const canEnableVisible = Boolean(line.brandId && hasSubgroup && hasPtr);
            const isSkipped = line.lineStatus === 'SKIPPED';
            const isCartonPktsOne =
              /\b(carton|box|cbb|case|bundle|bag)\b/i.test(line.uom) &&
              pkts === 1 &&
              !line.packetsConfirmed;
            const brandSubgroups = subgroups.filter((s) => !line.brandId || s.brandId === line.brandId);

            return (
              <div
                key={line.id}
                className={`bg-white rounded-2xl border p-4 space-y-3 shadow-sm transition-opacity ${
                  isSkipped
                    ? 'opacity-60 border-slate-200'
                    : isCartonPktsOne || line.lineStatus === 'NEEDS_REVIEW'
                    ? 'border-amber-300'
                    : line.lineStatus === 'NEW_ITEM'
                    ? 'border-blue-300'
                    : 'border-slate-200'
                }`}
              >
                {/* Row Header */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-xs font-bold">
                        #{line.serialNo}
                      </span>
                      {line.supplierItemCode && (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-xs font-mono">
                          {line.supplierItemCode}
                        </span>
                      )}
                      <span
                        title={line.lineStatus}
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          line.lineStatus === 'MATCHED'
                            ? 'bg-emerald-50 text-emerald-700'
                            : line.lineStatus === 'NEW_ITEM'
                            ? 'bg-blue-50 text-[#17307A]'
                            : line.lineStatus === 'SKIPPED'
                            ? 'bg-slate-100 text-slate-600'
                            : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {getLineStatusLabel(line.lineStatus, isHi)}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      <div>
                        <span className="text-[11px] font-semibold text-slate-500 mr-1.5">
                          {isHi ? 'बिल विवरण:' : 'Printed description:'}
                        </span>
                        <span className="text-sm font-bold text-slate-900">
                          {line.descriptionPrinted}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <label className="text-[11px] font-semibold text-[#17307A]">
                          {isHi ? 'दुकानदार को दिखने वाला नाम:' : 'Shop-facing name:'}
                        </label>
                        <input
                          type="text"
                          disabled={isSkipped}
                          defaultValue={line.displayName || line.descriptionPrinted}
                          onBlur={(e) => {
                            const val = e.target.value.trim();
                            if (val && val !== (line.displayName || '')) {
                              patchLine(line.id, { displayName: val });
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900 min-w-[220px] flex-1 max-w-md"
                        />
                      </div>
                    </div>
                    <div className="text-xs text-slate-700 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="px-1.5 py-0.5 rounded bg-blue-50 text-[#17307A] font-bold">
                        {line.quantityUnits} {uomDisplay}
                      </span>
                      <span className="font-medium">{totalUnitsText}</span>
                      <span>•</span>
                      <span>
                        {isHi ? 'लागत / इकाई:' : 'Cost / unit:'}{' '}
                        <strong>{unitCostFormatted}</strong>
                      </span>
                      <span>•</span>
                      <span>
                        {costPerBaseLabel}{' '}
                        <strong className="text-[#17307A]">{baseCostFormatted}</strong>
                      </span>
                      {line.extraPackInfo && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px]">
                          {formatExtraPackInfo(line.extraPackInfo, isHi)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Quick Flags & Carton=1 Confirm */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isCartonPktsOne && (
                      <button
                        type="button"
                        disabled={savingLineId === line.id}
                        onClick={() => patchLine(line.id, { packetsConfirmed: true })}
                        className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-bold hover:bg-red-700"
                      >
                        {isHi ? '1 पैकेट/कार्टन सत्यापित करें' : 'Confirm 1 pkt/carton'}
                      </button>
                    )}
                    {line.flags.map((f) => (
                      <span
                        key={f}
                        title={f}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium"
                      >
                        <AlertTriangle className="w-3 h-3" />
                        {describeFlag(f)}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Controls Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 pt-2 border-t border-slate-100 text-xs">
                  {/* Matched Product / + New / Skip */}
                  <div className="lg:col-span-3 min-w-0">
                    <label className="block font-semibold text-slate-600 mb-1">
                      {isHi ? 'उत्पाद मिलान या नया' : 'Match Product / New / Skip'}
                    </label>
                    <select
                      disabled={savingLineId === line.id}
                      value={
                        line.lineStatus === 'SKIPPED'
                          ? '__SKIP__'
                          : line.matchedProductId || '__NEW__'
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__SKIP__') {
                          patchLine(line.id, { lineStatus: 'SKIPPED' });
                        } else if (val === '__NEW__') {
                          patchLine(line.id, { matchedProductId: null, lineStatus: 'NEW_ITEM' });
                        } else {
                          patchLine(line.id, { matchedProductId: val });
                        }
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="__NEW__">
                        {isHi ? '+ नया आइटम बनाएं (छुपा रहेगा)' : '+ Create New Item (Starts Hidden)'}
                      </option>
                      <option value="__SKIP__">
                        {isHi ? 'इस पंक्ति को छोड़ें' : 'Skip This Line'}
                      </option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Brand Selector */}
                  <div className="lg:col-span-2 min-w-0">
                    <label className="block font-semibold text-slate-600 mb-1">
                      {isHi ? 'ब्रांड *' : 'Brand *'}
                    </label>
                    <select
                      disabled={savingLineId === line.id || isSkipped}
                      value={line.brandId || ''}
                      onChange={(e) => patchLine(line.id, { brandId: e.target.value || null })}
                      className={`w-full px-2.5 py-1.5 rounded-lg border bg-white ${
                        !isSkipped && !line.brandId
                          ? 'border-amber-500 ring-1 ring-amber-300'
                          : 'border-slate-300'
                      }`}
                    >
                      <option value="">
                        {line.flags.includes('BRAND_NEEDS_REVIEW')
                          ? isHi
                            ? 'समीक्षा आवश्यक — ब्रांड चुनें'
                            : 'Needs Review — Select brand'
                          : isHi
                          ? 'ब्रांड चुनें'
                          : 'Select brand'}
                      </option>
                      {brands.map((b) => (
                        <option key={b.id} value={b.id}>
                          {isHi && b.hindi_name ? b.hindi_name : b.name}
                        </option>
                      ))}
                    </select>
                    {!isSkipped && !line.brandId && (
                      <div className="text-[10px] font-bold text-amber-800 mt-0.5">
                        {isHi ? 'आयात पूर्ण करने के लिए ब्रांड चुनें' : 'Assign a brand before commit'}
                      </div>
                    )}
                  </div>

                  {/* Subgroup Selector/Input + Remember rule */}
                  <div className="lg:col-span-2 min-w-0">
                    <label className="block font-semibold text-slate-600 mb-1">
                      {isHi ? 'उत्पाद समूह *' : 'Subgroup *'}
                    </label>
                    <datalist id={`sg-list-${line.id}`}>
                      {brandSubgroups.map((sg) => (
                        <option key={sg.id} value={sg.name} />
                      ))}
                    </datalist>
                    <div className="space-y-1">
                      <input
                        type="text"
                        list={`sg-list-${line.id}`}
                        disabled={isSkipped}
                        defaultValue={line.subgroupName || line.subGroup || ''}
                        placeholder={isHi ? 'उत्पाद समूह' : 'Product subgroup'}
                        onBlur={(e) => {
                          const val = e.target.value.trim();
                          if (val !== (line.subgroupName || line.subGroup || '')) {
                            patchLine(line.id, { subGroup: val || null });
                          }
                        }}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                      />
                      {line.detectedPrefix && hasSubgroup && line.brandId && !rememberedLineIds.has(line.id) && (
                        <button
                          type="button"
                          disabled={savingLineId === line.id}
                          onClick={() =>
                            patchLine(line.id, {
                              brandId: line.brandId,
                              subGroup: line.subgroupName || line.subGroup,
                              rememberPrefix: true,
                              prefixValue: line.detectedPrefix,
                            })
                          }
                          className="inline-flex items-center gap-1 text-[10px] font-bold text-[#17307A] hover:underline"
                        >
                          <BookmarkCheck className="w-3 h-3" />
                          {isHi ? 'भविष्य के लिए याद रखें' : 'Remember this for future invoices'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Qty & Pkts & MRP & Base Unit */}
                  <div className="lg:col-span-3 min-w-0">
                    <label className="block font-semibold text-slate-600 mb-1">
                      {isHi ? 'पैकेट / जार, बेस यूनिट व दर' : 'Pack Qty, Base Unit & PTR (₹)'}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="1"
                        disabled={isSkipped}
                        defaultValue={line.packetsPerUnit ?? ''}
                        placeholder={isHi ? 'गिनती' : 'Qty'}
                        onBlur={(e) => {
                          const v = parseInt(e.target.value, 10);
                          if (Number.isFinite(v) && v >= 1 && v !== line.packetsPerUnit) {
                            patchLine(line.id, { packetsPerUnit: v });
                          }
                        }}
                        className="w-16 px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={isSkipped}
                        defaultValue={line.targetPtrPaise ? (line.targetPtrPaise / 100).toFixed(2) : ''}
                        placeholder={isHi ? 'विक्रय दर' : 'PTR ₹'}
                        onBlur={(e) => {
                          const num = parseFloat(e.target.value);
                          const nextPaise = Number.isFinite(num) ? Math.round(num * 100) : null;
                          if (nextPaise !== line.targetPtrPaise) {
                            patchLine(line.id, { targetPtrPaise: nextPaise });
                          }
                        }}
                        className="flex-1 min-w-[70px] px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold"
                      />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                      <span>{isHi ? 'बेस:' : 'Base:'}</span>
                      <select
                        disabled={isSkipped || savingLineId === line.id}
                        value={showCustomBaseInput ? '__other__' : (line.baseUnit || 'packet').toLowerCase()}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === '__other__') {
                            setCustomBaseUnitOpen((prev) => ({ ...prev, [line.id]: true }));
                          } else {
                            setCustomBaseUnitOpen((prev) => ({ ...prev, [line.id]: false }));
                            patchLine(line.id, { baseUnit: val });
                          }
                        }}
                        className="px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[11px] font-medium"
                      >
                        <option value="packet">{isHi ? 'पैकेट' : 'packet'}</option>
                        <option value="jar">{isHi ? 'जार' : 'jar'}</option>
                        <option value="piece">{isHi ? 'पीस' : 'piece'}</option>
                        <option value="__other__">{isHi ? 'अन्य' : 'other'}</option>
                      </select>
                      {showCustomBaseInput && (
                        <input
                          type="text"
                          disabled={isSkipped}
                          defaultValue={isKnownBaseUnit ? '' : line.baseUnit}
                          placeholder={isHi ? 'जैसे पाउच' : 'e.g. pouch'}
                          onBlur={(e) => {
                            const val = e.target.value.trim().toLowerCase();
                            if (val && val !== line.baseUnit) {
                              patchLine(line.id, { baseUnit: val });
                            }
                          }}
                          className="w-20 px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[11px]"
                        />
                      )}
                      <span>{isHi ? 'अधिकतम:' : 'MRP:'}</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={isSkipped}
                        defaultValue={line.mrpPaise ? (line.mrpPaise / 100).toFixed(2) : ''}
                        placeholder="0.00"
                        onBlur={(e) => {
                          const num = parseFloat(e.target.value);
                          const nextMrp = Number.isFinite(num) && num > 0 ? Math.round(num * 100) : null;
                          if (nextMrp !== line.mrpPaise) {
                            patchLine(line.id, { mrpPaise: nextMrp });
                          }
                        }}
                        className="w-20 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-[11px]"
                      />
                    </div>
                  </div>

                  {/* Catalog Visibility Gate (B4: requires Brand + Subgroup + PTR > 0) */}
                  <div className="lg:col-span-2 flex flex-col justify-between min-w-0">
                    <label className="block font-semibold text-slate-600 mb-1">
                      {isHi ? 'रिटेलर को दिखाएं' : 'Visible to Retailers'}
                    </label>
                    <button
                      type="button"
                      disabled={savingLineId === line.id || isSkipped || !canEnableVisible}
                      title={
                        !canEnableVisible
                          ? isHi
                            ? 'दिखाने के लिए ब्रांड, उत्पाद समूह व विक्रय दर भरें'
                            : 'Assign Brand, Subgroup and PTR > 0 first'
                          : undefined
                      }
                      onClick={() =>
                        patchLine(line.id, {
                          targetVisibleToRetailers: !line.targetVisibleToRetailers,
                        })
                      }
                      className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg font-bold border transition-colors ${
                        !canEnableVisible
                          ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                          : line.targetVisibleToRetailers
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {line.targetVisibleToRetailers ? (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          {isHi ? 'दिख रहा है' : 'Visible'}
                        </>
                      ) : (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          {isHi ? 'छुपा हुआ' : 'Hidden'}
                        </>
                      )}
                    </button>
                    {!canEnableVisible && !isSkipped && (
                      <span className="text-[10px] text-amber-700 mt-1">
                        {isHi ? 'ब्रांड, समूह व दर आवश्यक' : 'Needs brand, subgroup & PTR'}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Discard Draft Modal (A7) */}
        {discardModalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 max-w-md w-full shadow-xl space-y-4">
              <h3 className="text-base font-bold text-[#17307A]">
                {isHi ? 'ड्राफ्ट बिल हटाएं' : 'Discard Draft Invoice'}
              </h3>
              <p className="text-xs text-slate-600">
                {isHi
                  ? 'यह ड्राफ्ट हटाने का कारण लिखें:'
                  : 'Provide a reason for discarding this draft (recorded in audit log):'}
              </p>
              <form onSubmit={handleDiscardDraft} className="space-y-3">
                <input
                  type="text"
                  required
                  minLength={3}
                  value={discardReason}
                  onChange={(e) => setDiscardReason(e.target.value)}
                  placeholder={isHi ? 'कारण लिखें...' : 'Reason...'}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDiscardModalOpen(false)}
                    className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
                  >
                    {isHi ? 'रद्द करें' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={discarding || discardReason.trim().length < 3}
                    className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
                  >
                    {isHi ? 'ड्राफ्ट हटाएं' : 'Confirm Discard'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        <PinUnlockModal
          isOpen={pinModalOpen}
          sensitiveAction={pinSensitiveAction}
          onCancel={() => setPinModalOpen(false)}
          onSuccess={() => {
            setPinModalOpen(false);
            if (pinPurpose === 'COMMIT') executeCommit();
            else loadSuppliers();
          }}
        />
      </div>
    );
  }

  // STEP 1 OR STEP 2: UPLOAD / MANUAL / COLUMN MAPPING
  const selectedSupplier = suppliers.find((s) => s.id === supplierId);
  const selectedSupplierNeedsBrandReview = Boolean(
    selectedSupplier &&
      (selectedSupplier.hasNeedsReviewRules ||
        selectedSupplier.prefixRules?.some((r) => r.needsReview))
  );
  const selectedSupplierMissingDefaultBrand = Boolean(
    selectedSupplier && !selectedSupplier.defaultBrandId && !selectedSupplier.multiBrand
  );

  const inlineCanSave =
    inlineBrandMode === 'MULTI_BRAND'
      ? true
      : inlineBrandMode === 'EXISTING'
      ? Boolean(inlineBrandId)
      : inlineBrandMode === 'CREATE_NEW'
      ? Boolean(inlineNewBrandName.trim())
      : Boolean((inlineSameBrandName || selectedSupplier?.name || '').trim());

  const handleSaveInlineDefaultBrand = async () => {
    if (!selectedSupplier || !inlineCanSave) return;
    setSavingInlineBrand(true);
    setParseError(null);
    try {
      const res = await fetch('/api/distributor/suppliers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedSupplier.id,
          defaultBrandMode: inlineBrandMode,
          defaultBrandId: inlineBrandMode === 'EXISTING' ? inlineBrandId : null,
          defaultBrandName:
            inlineBrandMode === 'SAME_AS_SUPPLIER'
              ? inlineSameBrandName.trim() || selectedSupplier.name
              : inlineBrandMode === 'CREATE_NEW'
              ? inlineNewBrandName.trim()
              : null,
          multiBrand: inlineBrandMode === 'MULTI_BRAND',
          ...(inlineBrandMode === 'MULTI_BRAND' ? { isMultiBrand: true } : {}),
        }),
      });
      const json = await res.json();
      if ((res.status === 403 || res.status === 423) && json?.requiresPinVerification) {
        setPendingInlineAction('SAVE_BRAND');
        setPinPurpose('INLINE_BRAND');
        setPinSensitiveAction(res.status === 403);
        setPinModalOpen(true);
        return;
      }
      if (!res.ok) {
        setParseError(json.error || (isHi ? 'ब्रांड सहेजने में त्रुटि।' : 'Failed to save default brand.'));
        return;
      }
      setInlineBrandId('');
      setInlineNewBrandName('');
      if (Array.isArray(json.needsReviewRules) && json.needsReviewRules.length > 0) {
        setInlineNeedsReviewRules(json.needsReviewRules);
        setInlineNeedsReviewSupplier({ id: selectedSupplier.id, name: selectedSupplier.name });
      }
      await loadSuppliers();
    } catch {
      setParseError(isHi ? 'नेटवर्क त्रुटि।' : 'Network error.');
    } finally {
      setSavingInlineBrand(false);
    }
  };

  const handleResetInlineNeedsReviewRules = async () => {
    if (!inlineNeedsReviewSupplier) return;
    setParseError(null);
    const res = await fetch('/api/distributor/suppliers', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: inlineNeedsReviewSupplier.id,
        action: 'RESET_NEEDS_REVIEW_RULES',
      }),
    });
    const json = await res.json();
    if ((res.status === 403 || res.status === 423) && json?.requiresPinVerification) {
      setPendingInlineAction('RESET_RULES');
      setPinPurpose('INLINE_BRAND');
      setPinSensitiveAction(res.status === 403);
      setPinModalOpen(true);
      return;
    }
    if (!res.ok) {
      setParseError(json.error || (isHi ? 'नियम रीसेट नहीं हो सके।' : 'Failed to reset rules.'));
      return;
    }
    setInlineNeedsReviewRules([]);
    setInlineNeedsReviewSupplier(null);
    await loadSuppliers();
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <Link
            href="/d/inward"
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-[#17307A] mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {isHi ? 'सभी आवक बिल' : 'Back to Inward Invoices'}
          </Link>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17307A] flex items-center gap-2">
            <FileUp className="w-6 h-6 text-[#F58220]" />
            {isHi ? 'कंपनी बिल से स्टॉक आयात करें' : 'Import Supplier Purchase Invoice'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {isHi
              ? 'टेक्स्ट आधारित बिल अपलोड करें — लेआउट स्वतः पहचाना जाएगा और समीक्षा के बाद ही स्टॉक अपडेट होगा।'
              : 'Layouts are auto-detected from table column headers. Nothing updates inventory until you confirm.'}
          </p>
        </div>

        <Link
          href="/d/suppliers"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          {isHi ? 'सप्लायर प्रबंधित करें' : 'Manage Suppliers'}
        </Link>
      </div>

      {suppliersError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center justify-between gap-2">
          <span>{suppliersError}</span>
          <button
            type="button"
            onClick={loadSuppliers}
            className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold"
          >
            {isHi ? 'पुनः प्रयास करें' : 'Retry'}
          </button>
        </div>
      )}

      {parseError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{parseError}</span>
        </div>
      )}

      {selectedSupplierNeedsBrandReview && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              {isHi ? 'ब्रांड नियमों की समीक्षा आवश्यक है' : 'Brand rules need review'}
            </span>
          </div>
          <Link
            href="/d/suppliers"
            className="text-xs font-bold text-[#17307A] hover:underline"
          >
            {isHi ? 'सप्लायर पेज पर जांचें' : 'Review on Supplier Page'}
          </Link>
        </div>
      )}

      {inlineNeedsReviewSupplier && inlineNeedsReviewRules.length > 0 && (
        <NeedsReviewRulesPrompt
          isHi={isHi}
          supplierName={inlineNeedsReviewSupplier.name}
          rules={inlineNeedsReviewRules}
          onResetAll={handleResetInlineNeedsReviewRules}
          onKeep={() => {
            setInlineNeedsReviewRules([]);
            setInlineNeedsReviewSupplier(null);
          }}
          onReviewIndividually={() => {
            router.push(`/d/suppliers?reviewSupplierId=${inlineNeedsReviewSupplier.id}`);
          }}
        />
      )}

      {selectedSupplierMissingDefaultBrand && selectedSupplier && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-300 text-red-900 space-y-3 text-xs sm:text-sm">
          <div className="font-bold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>
              {isHi
                ? 'आयात से पहले इस सप्लायर के लिए डिफ़ॉल्ट ब्रांड चुनना आवश्यक है।'
                : 'Choose a default brand for this supplier before importing.'}
            </span>
          </div>
          <SupplierDefaultBrandSelector
            isHi={isHi}
            compact
            disabled={savingInlineBrand}
            supplierName={selectedSupplier.name}
            brands={wizardBrands}
            mode={inlineBrandMode}
            onModeChange={setInlineBrandMode}
            sameAsSupplierName={inlineSameBrandName}
            onSameAsSupplierNameChange={setInlineSameBrandName}
            existingBrandId={inlineBrandId}
            onExistingBrandIdChange={setInlineBrandId}
            newBrandName={inlineNewBrandName}
            onNewBrandNameChange={setInlineNewBrandName}
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={!inlineCanSave || savingInlineBrand}
              onClick={handleSaveInlineDefaultBrand}
              className="px-4 py-2 rounded-xl bg-[#17307A] text-white text-xs font-bold hover:bg-[#11255e] disabled:opacity-50"
            >
              {savingInlineBrand
                ? isHi
                  ? 'सहेजा जा रहा है...'
                  : 'Saving...'
                : isHi
                ? 'ब्रांड विकल्प सहेजें'
                : 'Save Brand Setting'}
            </button>
          </div>
        </div>
      )}

      {selectedSupplier?.multiBrand && (
        <div className="p-3.5 rounded-2xl bg-purple-50 border border-purple-200 text-purple-950 text-xs flex items-center justify-between gap-2">
          <span>
            {isHi
              ? 'यह सप्लायर कई ब्रांड बेचता है — ब्रांड उपसर्ग नियमों से चुना जाएगा और बिना नियम वाली पंक्तियाँ समीक्षा आवश्यक रहेंगी।'
              : 'Multi-brand supplier: brands come from prefix rules, and unmatched lines are flagged Needs Review until you assign a brand.'}
          </span>
          <Link
            href={`/d/suppliers?reviewSupplierId=${selectedSupplier.id}`}
            className="font-bold text-[#17307A] hover:underline shrink-0"
          >
            {isHi ? 'नियम संपादित करें' : 'Edit Rules'}
          </Link>
        </div>
      )}

      {!needsColumnMapping ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isHi ? 'सप्लायर चुनें *' : 'Supplier *'}
              </label>
              <select
                value={supplierId}
                autoComplete="off"
                disabled={suppliersLoading}
                onChange={(e) => {
                  const nextId = e.target.value;
                  const nextSup = suppliers.find((s) => s.id === nextId);
                  setSupplierId(nextId);
                  setTemplateOverride('AUTO');
                  setParsedDetectionResult(null);
                  setInlineBrandMode('SAME_AS_SUPPLIER');
                  setInlineSameBrandName(nextSup?.name || '');
                  setInlineBrandId('');
                  setInlineNewBrandName('');
                  setInlineNeedsReviewRules([]);
                  setInlineNeedsReviewSupplier(null);
                }}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#17307A]"
              >
                {suppliersLoading ? (
                  <option value="">{isHi ? 'लोड हो रहा है...' : 'Loading suppliers...'}</option>
                ) : (
                  <option value="">
                    {suppliers.length === 0
                      ? isHi
                        ? 'कोई सप्लायर नहीं मिला'
                        : 'No suppliers found'
                      : isHi
                      ? 'सप्लायर चुनें'
                      : 'Select supplier'}
                  </option>
                )}
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isHi ? 'बिल लेआउट (वैकल्पिक बदलाव)' : 'Invoice Layout (Override)'}
              </label>
              <select
                value={templateOverride}
                onChange={(e) => setTemplateOverride(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#17307A]"
              >
                <option value="AUTO">
                  {isHi ? 'फ़ाइल से स्वतः पहचानें' : 'Auto-detect from file'}
                </option>
                {selectedSupplier?.layoutVersions && selectedSupplier.layoutVersions.length > 0 && (
                  <optgroup label={isHi ? 'सहेजे गए लेआउट संस्करण' : 'Saved Layout Versions'}>
                    {selectedSupplier.layoutVersions.map((lv) => (
                      <option key={lv.id} value={`VERSION:${lv.id}`}>
                        {isHi
                          ? `संस्करण ${lv.versionNumber} • ${getLayoutLabel(lv.baseTemplateKey)}`
                          : `v${lv.versionNumber} • ${getLayoutLabel(lv.baseTemplateKey)}`}
                      </option>
                    ))}
                  </optgroup>
                )}
                <option value="LAYOUT_A_EXPLICIT">
                  {isHi ? 'ब्रिटानिया शैली' : 'Britannia style'}
                </option>
                <option value="LAYOUT_B_EMBEDDED">
                  {isHi ? 'येलो डायमंड शैली' : 'Yellow Diamond style'}
                </option>
                <option value="GENERIC_TABULAR">
                  {isHi ? 'सीएसवी या एक्सेल' : 'CSV or Excel'}
                </option>
              </select>
              {selectedSupplier?.templateKey && (
                <p className="text-[11px] text-slate-500 mt-1">
                  {isHi
                    ? `इस सप्लायर के लिए अंतिम प्रयुक्त: ${getLayoutLabel(selectedSupplier.templateKey)}`
                    : `Last used for this supplier: ${getLayoutLabel(selectedSupplier.templateKey)}`}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isHi ? 'बिल संदर्भ संख्या *' : 'Reference / Bill No. *'}
              </label>
              <input
                type="text"
                required
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                placeholder="INW-2026-01"
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#17307A]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isHi ? 'बिल तिथि' : 'Invoice Date'}
              </label>
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#17307A]"
              />
              <div className="text-[11px] font-semibold text-[#17307A] mt-1">
                {formatUnambiguousDate(invoiceDate, language)}
              </div>
            </div>
          </div>

          <div className="border-2 border-dashed border-slate-300 rounded-2xl p-6 text-center bg-slate-50 space-y-2">
            <FileUp className="w-8 h-8 text-[#17307A] mx-auto" />
            <div className="text-sm font-semibold text-slate-800">
              {isHi
                ? 'टेक्स्ट पीडीएफ, एक्सेल या सीएसवी फ़ाइल चुनें (अधिकतम 5 एमबी)'
                : 'Select a text-based PDF, Excel (.xlsx), or CSV file (Max 5 MB)'}
            </div>
            <p className="text-xs text-slate-500">
              {isHi
                ? 'फ़ाइलें केवल मेमोरी में पढ़ी जाती हैं और कभी डिस्क पर नहीं सहेजी जातीं।'
                : 'Columns are auto-detected by header names. Scanned image files are refused.'}
            </p>
            <input
              type="file"
              accept=".pdf,.xlsx,.csv,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => {
                const f = e.target.files?.[0] || null;
                setSelectedFile(f);
                setParsedDetectionResult(null);
              }}
              className="mt-2 inline-block text-xs text-slate-700 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-[#17307A] file:text-white hover:file:bg-[#11255e]"
            />
          </div>

          {parsedDetectionResult && (
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs font-semibold text-[#17307A]">
              {(() => {
                const lbl = getLayoutLabel(parsedDetectionResult.layoutKey);
                return isHi
                  ? `पहचाना गया: ${lbl} (${parsedDetectionResult.totalRequired} में से ${parsedDetectionResult.matchedRequired} आवश्यक कॉलम शीर्षक मिले)`
                  : `Detected: ${lbl} (${parsedDetectionResult.matchedRequired} of ${parsedDetectionResult.totalRequired} required column headings matched)`;
              })()}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {/* C7 Manual or CSV Fallback Controls */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setShowManualFallback(!showManualFallback)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
              >
                <Table2 className="w-3.5 h-3.5 text-[#17307A]" />
                {isHi ? 'मैन्युअल दर्ज करें या सीएसवी टेम्पलेट उपयोग करें' : 'Enter manually or use CSV template'}
              </button>
              <a
                href="/api/distributor/supplier-invoices/manual?template=csv"
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-blue-200 bg-blue-50 text-[#17307A] font-semibold hover:bg-blue-100"
              >
                <Download className="w-3.5 h-3.5" />
                {isHi ? 'सीएसवी टेम्पलेट डाउनलोड करें' : 'Download CSV Template'}
              </a>
            </div>

            <button
              type="button"
              disabled={
                parsing ||
                !supplierId ||
                !selectedFile ||
                !referenceNumber.trim() ||
                selectedSupplierMissingDefaultBrand
              }
              onClick={() => submitParse()}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#F58220] text-white text-sm font-bold hover:bg-[#e07314] disabled:opacity-50"
            >
              {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {parsing
                ? isHi
                  ? 'तालिका पढ़ी जा रही है...'
                  : 'Extracting Table...'
                : isHi
                ? 'बिल पढ़ें और जांचें'
                : 'Parse & Review Lines'}
            </button>
          </div>

          {/* C7 Expandable Manual Stock Entry Table */}
          {showManualFallback && (
            <form
              onSubmit={handleSubmitManualFallback}
              className="border-t border-slate-200 pt-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#17307A]">
                  {isHi ? 'मैन्युअल बिल प्रविष्टि' : 'Manual Stock Entry'}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    setManualRows([
                      ...manualRows,
                      {
                        supplierItemCode: '',
                        description: '',
                        quantity: '1',
                        uom: 'CARTON',
                        packetsPerUnit: '24',
                        mrpRupees: '',
                        rateRupees: '',
                      },
                    ])
                  }
                  className="text-xs font-semibold text-[#17307A] hover:underline flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {isHi ? 'पंक्ति जोड़ें' : 'Add Row'}
                </button>
              </div>
              <div className="space-y-2">
                {manualRows.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-2 sm:grid-cols-7 gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200 text-xs"
                  >
                    <input
                      type="text"
                      value={row.description}
                      onChange={(e) => {
                        const next = [...manualRows];
                        next[idx].description = e.target.value;
                        setManualRows(next);
                      }}
                      placeholder={isHi ? 'विवरण *' : 'Description *'}
                      className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    />
                    <input
                      type="number"
                      step="0.01"
                      value={row.quantity}
                      onChange={(e) => {
                        const next = [...manualRows];
                        next[idx].quantity = e.target.value;
                        setManualRows(next);
                      }}
                      placeholder={isHi ? 'मात्रा' : 'Qty'}
                      className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    />
                    <input
                      type="text"
                      value={row.uom}
                      onChange={(e) => {
                        const next = [...manualRows];
                        next[idx].uom = e.target.value;
                        setManualRows(next);
                      }}
                      placeholder={isHi ? 'इकाई' : 'Unit'}
                      className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    />
                    <input
                      type="number"
                      value={row.packetsPerUnit}
                      onChange={(e) => {
                        const next = [...manualRows];
                        next[idx].packetsPerUnit = e.target.value;
                        setManualRows(next);
                      }}
                      placeholder={isHi ? 'पैकेट' : 'Pkts'}
                      className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    />
                    <input
                      type="number"
                      step="0.01"
                      value={row.mrpRupees}
                      onChange={(e) => {
                        const next = [...manualRows];
                        next[idx].mrpRupees = e.target.value;
                        setManualRows(next);
                      }}
                      placeholder={isHi ? 'अधिकतम मूल्य' : 'MRP'}
                      className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    />
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        step="0.01"
                        value={row.rateRupees}
                        onChange={(e) => {
                          const next = [...manualRows];
                          next[idx].rateRupees = e.target.value;
                          setManualRows(next);
                        }}
                        placeholder={isHi ? 'दर ₹' : 'Rate'}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                      />
                      {manualRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setManualRows(manualRows.filter((_, i) => i !== idx))}
                          className="p-1 text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submittingManual}
                  className="px-5 py-2 rounded-xl bg-[#17307A] text-white text-xs font-bold hover:bg-[#11255e] disabled:opacity-50"
                >
                  {submittingManual
                    ? isHi
                      ? 'सहेजा जा रहा है...'
                      : 'Saving...'
                    : isHi
                    ? 'मैन्युअल ड्राफ्ट बनाएं'
                    : 'Create Draft from Manual Rows'}
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        /* Step 2: C2 & C3 Unified Column Mapping Screen for PDFs, Excel and CSV */
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-5">
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold">
                {isHi ? 'इस फ़ाइल के कॉलम बदल गए हैं' : "This file's columns have changed"}
              </h2>
              {mappingReason && <p className="text-xs mt-0.5">{mappingReason}</p>}
            </div>
          </div>

          {/* Interactive Table: first 10 table rows + dropdown above each column */}
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  {rawHeaders.map((hdr, colIdx) => (
                    <th key={colIdx} className="p-2.5 min-w-[140px] align-top">
                      <div className="font-bold text-slate-700 mb-1.5 truncate" title={hdr}>
                        {hdr}
                      </div>
                      <select
                        value={colFieldByIndex[colIdx] || 'ignore'}
                        onChange={(e) =>
                          setColFieldByIndex({
                            ...colFieldByIndex,
                            [colIdx]: e.target.value as ColumnMappingField,
                          })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-[#17307A]"
                      >
                        {MAPPING_FIELD_CHOICES.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {isHi ? opt.hi : opt.en}
                          </option>
                        ))}
                      </select>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rawTableRows.slice(0, 10).map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-slate-50/50">
                    {rawHeaders.map((_, colIdx) => (
                      <td key={colIdx} className="px-2.5 py-2 text-slate-600">
                        {row[colIdx] || ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* C3 Live Preview Section */}
          {mappingPreview && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-bold text-[#17307A]">
                <span>
                  {isHi ? 'पार्स परिणाम पूर्वावलोकन' : 'Live Parsed Preview'} ({mappingPreview.lineCount}{' '}
                  {isHi ? 'पंक्तियाँ' : 'lines'})
                </span>
                <span>
                  {isHi ? 'कुल योग:' : 'Printed Total:'}{' '}
                  {mappingPreview.printedTableTotalPaise === null
                    ? isHi
                      ? 'अनुपस्थित'
                      : 'Total not found'
                    : formatMoney(mappingPreview.printedTableTotalPaise)}
                </span>
              </div>
              {mappingPreview.checks?.items?.length > 0 && (
                <div className="space-y-1">
                  {mappingPreview.checks.items.map((chk, idx) => (
                    <div key={idx} className="text-[11px] text-amber-800 font-medium" title={chk.code}>
                      • {getCheckCodeLabel(chk.code, isHi)}: {isHi ? chk.messageHi : chk.messageEn}
                    </div>
                  ))}
                </div>
              )}
              <div className="overflow-x-auto bg-white rounded-lg border border-slate-200">
                <table className="w-full text-[11px] text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                    <tr>
                      <th className="p-2">{isHi ? 'विवरण' : 'Description'}</th>
                      <th className="p-2">{isHi ? 'मात्रा' : 'Qty'}</th>
                      <th className="p-2">{isHi ? 'पैकेट' : 'Pkts'}</th>
                      <th className="p-2">{isHi ? 'दर' : 'Rate'}</th>
                      <th className="p-2">{isHi ? 'कुल' : 'Total'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {mappingPreview.lines.slice(0, 5).map((l, idx) => (
                      <tr key={idx}>
                        <td className="p-2 font-medium text-slate-900">{l.descriptionPrinted}</td>
                        <td className="p-2">{l.quantityUnits} {l.uom}</td>
                        <td className="p-2">{l.packetsPerUnit ?? '—'}</td>
                        <td className="p-2">{formatMoney(l.ratePerUnitPaise)}</td>
                        <td className="p-2">{formatMoney(l.grossValuePaise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setNeedsColumnMapping(false);
                setMappingPreview(null);
              }}
              className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
            >
              {isHi ? 'वापस' : 'Back'}
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={previewLoading}
                onClick={() => submitParse({ previewOnly: true })}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#17307A] text-[#17307A] text-xs font-bold hover:bg-blue-50 disabled:opacity-50"
              >
                {previewLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                {isHi ? 'पूर्वावलोकन देखें' : 'Preview Result'}
              </button>
              <button
                type="button"
                disabled={
                  parsing ||
                  !Object.values(colFieldByIndex).includes('description') ||
                  !Object.values(colFieldByIndex).includes('quantity') ||
                  !Object.values(colFieldByIndex).includes('rate')
                }
                onClick={() => submitParse({ saveMapping: true })}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#17307A] text-white text-xs font-bold hover:bg-[#11255e] disabled:opacity-50"
              >
                {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {isHi ? 'नया लेआउट संस्करण सहेजें और पार्स करें' : 'Save New Layout Version & Parse'}
              </button>
            </div>
          </div>
        </div>
      )}

      <PinUnlockModal
        isOpen={pinModalOpen}
        sensitiveAction={pinSensitiveAction}
        onCancel={() => {
          setPinModalOpen(false);
          setPendingInlineAction(null);
        }}
        onSuccess={() => {
          setPinModalOpen(false);
          if (pinPurpose === 'COMMIT') executeCommit();
          else if (pinPurpose === 'INLINE_BRAND') {
            const act = pendingInlineAction;
            setPendingInlineAction(null);
            if (act === 'RESET_RULES') handleResetInlineNeedsReviewRules();
            else handleSaveInlineDefaultBrand();
          } else loadSuppliers();
        }}
      />
    </div>
  );
}
