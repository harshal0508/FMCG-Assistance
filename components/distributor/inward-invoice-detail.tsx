'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Copy,
  PackageCheck,
  Loader2,
} from 'lucide-react';
import { useTranslation } from '@/lib/i18n/context';
import { formatUnambiguousDate } from '@/lib/format-date';
import { PinUnlockModal } from '@/components/distributor/pin-unlock-modal';
import InwardImportWizard from '@/components/distributor/inward-import-wizard';
import { getLineStatusLabel } from '@/components/distributor/inward-status-labels';

export default function InwardInvoiceDetail({ invoiceId }: { invoiceId: string }) {
  const { language } = useTranslation();
  const isHi = language === 'hi';

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reversing, setReversing] = useState(false);
  const [reverseError, setReverseError] = useState<string | null>(null);
  const [blockingItems, setBlockingItems] = useState<
    {
      productId: string;
      productName: string;
      currentStock: number;
      requiredToReverse?: number;
      reversalQty?: number;
      shortfall?: number;
      baseUnit?: string;
    }[]
  >([]);
  const [pinModalOpen, setPinModalOpen] = useState(false);

  const loadDetail = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/distributor/supplier-invoices/${invoiceId}`);
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || (isHi ? 'बिल लोड नहीं हो सका।' : 'Failed to load invoice.'));
        return;
      }
      setData(json);
    } catch {
      setError(isHi ? 'नेटवर्क त्रुटि।' : 'Network error.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [invoiceId]);

  const handleReverse = async () => {
    setReversing(true);
    setReverseError(null);
    setBlockingItems([]);
    try {
      const res = await fetch(`/api/distributor/supplier-invoices/${invoiceId}/reverse`, {
        method: 'POST',
      });
      const json = await res.json();
      if (
        res.status === 423 ||
        json.requiresPinVerification ||
        json.code === 'PIN_REQUIRED_FOR_SENSITIVE_ACTION'
      ) {
        setPinModalOpen(true);
        return;
      }
      if (!res.ok) {
        setReverseError(
          json.error || (isHi ? 'बिल निरस्त नहीं किया जा सका।' : 'Cannot reverse invoice.')
        );
        if (Array.isArray(json.blockingItems)) {
          setBlockingItems(json.blockingItems);
        }
        return;
      }
      await loadDetail();
    } catch {
      setReverseError(isHi ? 'नेटवर्क त्रुटि।' : 'Network error.');
    } finally {
      setReversing(false);
    }
  };

  const formatMoney = (paise: number | null | undefined) =>
    paise === null || paise === undefined
      ? '—'
      : `₹${(paise / 100).toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-600 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-[#17307A]" />
        {isHi ? 'बिल विवरण लोड हो रहा है...' : 'Loading invoice details...'}
      </div>
    );
  }

  if (error || !data?.invoice) {
    return (
      <div className="bg-white rounded-2xl border border-red-200 p-6 text-red-700 text-sm">
        {error || (isHi ? 'बिल नहीं मिला।' : 'Invoice not found.')}
      </div>
    );
  }

  const inv = data.invoice;
  const movements = data.movements || [];

  // When still DRAFT, render the interactive review/edit/commit wizard directly
  if (inv.status === 'DRAFT') {
    return (
      <InwardImportWizard
        initialInvoiceId={inv.id}
        onCommitted={() => {
          loadDetail();
        }}
      />
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <Link
            href="/d/inward"
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-[#17307A] mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {isHi ? 'सभी आवक बिल' : 'All Inward Invoices'}
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold text-[#17307A]">
              {inv.supplier.name} — {inv.referenceNumber}
            </h1>
            {inv.status === 'COMMITTED' ? (
              <span className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {isHi ? 'स्टॉक में जुड़ा' : 'Committed'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-300">
                <RotateCcw className="w-3.5 h-3.5" />
                {isHi ? 'निरस्त' : 'Reversed'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 mt-1">
            {isHi ? 'बिल तिथि:' : 'Invoice Date:'}{' '}
            {formatUnambiguousDate(inv.invoiceDate, language)} •{' '}
            {isHi ? 'तालिका योग:' : 'Printed Table Total:'}{' '}
            <strong>
              {inv.printedTableTotalPaise === null || inv.printedTableTotalPaise === undefined
                ? isHi
                  ? 'कुल योग अनुपस्थित'
                  : 'Total not found'
                : formatMoney(inv.printedTableTotalPaise)}
            </strong>
          </p>
        </div>

        {inv.status === 'COMMITTED' && (
          <button
            type="button"
            disabled={reversing}
            onClick={handleReverse}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50"
          >
            {reversing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RotateCcw className="w-4 h-4" />
            )}
            {isHi ? 'यह बिल निरस्त करें' : 'Reverse Invoice'}
          </button>
        )}
      </div>

      {inv.duplicateCopiesDetected && (
        <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-[#17307A] text-sm flex items-center gap-2">
          <Copy className="w-4 h-4 shrink-0" />
          <span>
            {isHi
              ? `इस पीडीएफ में ${inv.copiesCount} प्रतियां मिलीं, केवल एक प्रति आयात की गई।`
              : `Duplicate copies detected (${inv.copiesCount} copies), one copy imported.`}
          </span>
        </div>
      )}

      {/* Negative Stock Reversal Block Alert */}
      {reverseError && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-300 text-red-900 space-y-2">
          <div className="font-bold text-sm flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-red-600" />
            <span>
              {blockingItems.length > 0 && isHi
                ? `बिल निरस्त नहीं किया जा सकता: ${blockingItems.length} उत्पाद शून्य स्टॉक से नीचे चले जाएंगे।`
                : reverseError}
            </span>
          </div>
          {blockingItems.length > 0 && (
            <div className="space-y-1.5 pt-1 text-xs">
              {blockingItems.map((b) => (
                <div
                  key={b.productId}
                  className="bg-white rounded-xl p-2.5 border border-red-200 flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="font-bold">{b.productName}</span>
                  <span>
                    {isHi ? 'वर्तमान स्टॉक:' : 'Current stock:'}{' '}
                    <strong>
                      {b.currentStock} {b.baseUnit || ''}
                    </strong>{' '}
                    • {isHi ? 'रिवर्स मात्रा:' : 'Reversal qty:'}{' '}
                    <strong>
                      {b.requiredToReverse ?? b.reversalQty ?? 0} {b.baseUnit || ''}
                    </strong>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Group Summary (if present in Layout B) */}
      {Array.isArray(inv.groupSummary) && inv.groupSummary.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
          <h2 className="text-sm font-bold text-[#17307A]">
            {isHi ? 'समूह सारांश तालिका' : 'Item-Group Summary'}
          </h2>
          <div className="flex flex-wrap gap-2">
            {inv.groupSummary.map((g: any, idx: number) => (
              <div
                key={idx}
                className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs"
              >
                <span className="font-semibold text-slate-800">{g.groupName}:</span>{' '}
                <strong className="text-[#17307A]">{g.quantityUnits}</strong>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Line Items */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 font-bold text-sm text-[#17307A]">
          {isHi ? 'आइटम पंक्तियाँ' : 'Imported Line Items'} ({inv.lines.length})
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600 bg-slate-50/50">
                <th className="px-3 py-2.5">#</th>
                <th className="px-3 py-2.5">{isHi ? 'विवरण' : 'Description'}</th>
                <th className="px-3 py-2.5">{isHi ? 'मात्रा' : 'Qty'}</th>
                <th className="px-3 py-2.5">{isHi ? 'लागत / बेस' : 'Cost / Base'}</th>
                <th className="px-3 py-2.5">{isHi ? 'लक्ष्य पीटीआर' : 'Target PTR'}</th>
                <th className="px-3 py-2.5">{isHi ? 'स्थिति' : 'Status'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {inv.lines.map((l: any) => (
                <tr key={l.id}>
                  <td className="px-3 py-2.5 font-semibold">{l.serialNo}</td>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-slate-900">
                      {l.displayName || l.descriptionPrinted}
                    </div>
                    {l.displayName && l.displayName !== l.descriptionPrinted && (
                      <div className="text-[11px] text-slate-500">
                        {isHi ? 'बिल विवरण:' : 'Printed:'} {l.descriptionPrinted}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500">
                      {l.brandName || '—'} {l.subGroup ? `• ${l.subGroup}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    {l.quantityUnits} {l.uom} × {l.packetsPerUnit || 1} ={' '}
                    {l.quantityBase.toLocaleString('en-IN')} {l.baseUnit}
                  </td>
                  <td className="px-3 py-2.5 font-semibold">
                    {formatMoney(l.computedCostPerBaseUnitPaise)}
                  </td>
                  <td className="px-3 py-2.5 font-semibold">{formatMoney(l.targetPtrPaise)}</td>
                  <td className="px-3 py-2.5">
                    <span
                      title={l.lineStatus}
                      className="px-2 py-0.5 rounded bg-slate-100 font-semibold"
                    >
                      {getLineStatusLabel(l.lineStatus, isHi)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile line cards */}
        <div className="md:hidden divide-y divide-slate-100">
          {inv.lines.map((l: any) => (
            <div key={l.id} className="p-3.5 space-y-1 text-xs">
              <div className="flex justify-between gap-2">
                <span className="font-bold text-slate-900">
                  #{l.serialNo} {l.displayName || l.descriptionPrinted}
                </span>
                <span
                  title={l.lineStatus}
                  className="px-2 py-0.5 rounded bg-slate-100 font-semibold shrink-0"
                >
                  {getLineStatusLabel(l.lineStatus, isHi)}
                </span>
              </div>
              <div className="text-slate-600">
                {l.quantityUnits} {l.uom} × {l.packetsPerUnit || 1} = {l.quantityBase} {l.baseUnit} •{' '}
                {formatMoney(l.computedCostPerBaseUnitPaise)}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Stock Movement Ledger Trail */}
      {movements.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 font-bold text-sm text-[#17307A] flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-[#F58220]" />
            {isHi ? 'लिंक्ड स्टॉक लेजर प्रविष्टियां' : 'Linked Stock Movements'}
          </div>
          <div className="divide-y divide-slate-100">
            {movements.map((m: any) => (
              <div
                key={m.id}
                className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-bold text-slate-800">{m.tenant_product?.name}</span>{' '}
                  <span className="text-slate-500">({m.reason})</span>
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className={`font-bold ${
                      m.change >= 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {m.change >= 0 ? `+${m.change}` : m.change}{' '}
                    {m.tenant_product?.base_unit}
                  </span>
                  <span className="text-slate-500">
                    {new Date(m.created_at).toLocaleDateString('en-IN')}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <PinUnlockModal
        isOpen={pinModalOpen}
        sensitiveAction
        title={isHi ? 'बिल निरस्त करने की पुष्टि' : 'Confirm Invoice Reversal'}
        subtitle={
          isHi
            ? 'स्टॉक घटाने के लिए अपना 6-अंकीय सुरक्षा पिन दर्ज करें'
            : 'Enter your 6-digit security PIN to reverse this inward invoice'
        }
        onSuccess={() => {
          setPinModalOpen(false);
          handleReverse();
        }}
        onCancel={() => setPinModalOpen(false)}
      />
    </div>
  );
}
