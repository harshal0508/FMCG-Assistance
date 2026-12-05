'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  FileUp,
  Search,
  CheckCircle2,
  Clock,
  RotateCcw,
  AlertTriangle,
  Copy,
  Building2,
  ChevronRight,
  Trash2,
} from 'lucide-react';
import { useTranslation } from '@/lib/i18n/context';
import { formatUnambiguousDate } from '@/lib/format-date';

interface InwardInvoiceRow {
  id: string;
  supplierId: string;
  supplierName: string;
  templateKey: string;
  detectedLayoutKey?: string | null;
  legacyBrandModelWarning?: boolean;
  referenceNumber: string;
  invoiceDate: string;
  printedTableTotalPaise: number | null;
  status: 'DRAFT' | 'COMMITTED' | 'REVERSED';
  duplicateCopiesDetected: boolean;
  copiesCount: number;
  lineCount: number;
  checksSummary: {
    hasBlockingErrors?: boolean;
    allErrorsAcknowledged?: boolean;
  };
  createdAt: string;
  committedAt: string | null;
  reversedAt: string | null;
}

export default function InwardInvoicesList() {
  const { language } = useTranslation();
  const isHi = language === 'hi';

  const [invoices, setInvoices] = useState<InwardInvoiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // A7 Discard Draft Modal
  const [discardTarget, setDiscardTarget] = useState<InwardInvoiceRow | null>(null);
  const [discardReason, setDiscardReason] = useState('');
  const [discarding, setDiscarding] = useState(false);

  const loadInvoices = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter === 'OLD_DRAFTS') {
        params.set('oldDrafts', 'true');
      } else if (statusFilter !== 'ALL') {
        params.set('status', statusFilter);
      }
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      const res = await fetch(`/api/distributor/supplier-invoices?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || (isHi ? 'बिल सूची लोड नहीं हुई।' : 'Failed to load invoices.'));
        return;
      }
      setInvoices(data.invoices || []);
    } catch {
      setError(isHi ? 'नेटवर्क त्रुटि।' : 'Network error loading invoices.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInvoices();
  }, [statusFilter]);

  const handleDiscardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!discardTarget) return;
    setDiscarding(true);
    setError(null);
    try {
      const res = await fetch(`/api/distributor/supplier-invoices/${discardTarget.id}/discard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: discardReason.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || (isHi ? 'ड्राफ्ट हटाया नहीं जा सका।' : 'Could not discard draft.'));
        return;
      }
      setDiscardTarget(null);
      setDiscardReason('');
      await loadInvoices();
    } catch {
      setError(isHi ? 'नेटवर्क त्रुटि।' : 'Network error discarding draft.');
    } finally {
      setDiscarding(false);
    }
  };

  const statusBadge = (status: InwardInvoiceRow['status']) => {
    if (status === 'COMMITTED') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <CheckCircle2 className="w-3.5 h-3.5" />
          {isHi ? 'स्टॉक में जुड़ा' : 'Committed'}
        </span>
      );
    }
    if (status === 'REVERSED') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-300">
          <RotateCcw className="w-3.5 h-3.5" />
          {isHi ? 'निरस्त' : 'Reversed'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
        <Clock className="w-3.5 h-3.5" />
        {isHi ? 'समीक्षा लंबित' : 'Draft Review'}
      </span>
    );
  };

  const formatPrintedTotal = (paise: number | null) => {
    if (paise === null || paise === undefined) {
      return (
        <span className="text-amber-700 text-xs font-semibold">
          {isHi ? 'कुल योग अनुपस्थित' : 'Total not found'}
        </span>
      );
    }
    return `₹${(paise / 100).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17307A] flex items-center gap-2">
            <FileUp className="w-6 h-6 text-[#F58220]" />
            {isHi ? 'सप्लायर आवक बिल' : 'Inward Supplier Invoices'}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {isHi
              ? 'कंपनी बिलों से स्टॉक आवक की समीक्षा, सत्यापन और रिवर्सल इतिहास देखें।'
              : 'Review imported purchase bills, verify line checks, commit stock, or reverse entries.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/d/suppliers"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50"
          >
            <Building2 className="w-4 h-4" />
            {isHi ? 'सप्लायर सेटिंग्स' : 'Suppliers'}
          </Link>
          <Link
            href="/d/inward/import"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#F58220] text-white text-sm font-semibold hover:bg-[#e07314] shadow-sm"
          >
            <FileUp className="w-4 h-4" />
            {isHi ? 'नया बिल आयात करें' : 'Import Invoice'}
          </Link>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(['ALL', 'DRAFT', 'OLD_DRAFTS', 'COMMITTED', 'REVERSED'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                statusFilter === st
                  ? 'bg-[#17307A] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {st === 'ALL'
                ? isHi
                  ? 'सभी'
                  : 'All'
                : st === 'DRAFT'
                ? isHi
                  ? 'लंबित ड्राफ्ट'
                  : 'Draft'
                : st === 'OLD_DRAFTS'
                ? isHi
                  ? 'पुराने ड्राफ्ट'
                  : 'Old Drafts'
                : st === 'COMMITTED'
                ? isHi
                  ? 'स्टॉक में जुड़ा'
                  : 'Committed'
                : isHi
                ? 'निरस्त'
                : 'Reversed'}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadInvoices();
          }}
          className="flex items-center gap-2"
        >
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isHi ? 'संदर्भ संख्या से खोजें...' : 'Search by reference no...'}
              className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#17307A]"
            />
          </div>
          <button
            type="submit"
            className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-800 text-xs font-semibold hover:bg-slate-200"
          >
            {isHi ? 'खोजें' : 'Find'}
          </button>
        </form>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          {isHi ? 'आवक बिल लोड हो रहे हैं...' : 'Loading inward invoices...'}
        </div>
      ) : invoices.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
          <FileUp className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="text-slate-700 font-semibold">
            {isHi ? 'कोई आवक बिल नहीं मिला।' : 'No inward supplier invoices found.'}
          </p>
          <Link
            href="/d/inward/import"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#17307A] text-white text-sm font-semibold hover:bg-[#11255e]"
          >
            {isHi ? 'पहला बिल आयात करें' : 'Import Invoice'}
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Desktop Table */}
          <div className="hidden md:block bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3">{isHi ? 'संदर्भ संख्या' : 'Reference'}</th>
                  <th className="px-4 py-3">{isHi ? 'सप्लायर' : 'Supplier'}</th>
                  <th className="px-4 py-3">{isHi ? 'तिथि' : 'Invoice Date'}</th>
                  <th className="px-4 py-3">{isHi ? 'पंक्तियाँ' : 'Lines'}</th>
                  <th className="px-4 py-3">{isHi ? 'तालिका योग' : 'Printed Total'}</th>
                  <th className="px-4 py-3">{isHi ? 'स्थिति' : 'Status'}</th>
                  <th className="px-4 py-3 text-right">{isHi ? 'कार्रवाई' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-bold text-[#17307A]">
                      <div>{inv.referenceNumber}</div>
                      {inv.duplicateCopiesDetected && (
                        <span className="inline-flex items-center gap-1 mt-0.5 text-[11px] font-medium text-amber-700">
                          <Copy className="w-3 h-3" />
                          {isHi
                            ? `${inv.copiesCount} प्रतियां में से एक आयातित`
                            : `${inv.copiesCount} copies deduplicated`}
                        </span>
                      )}
                      {inv.legacyBrandModelWarning && inv.status === 'DRAFT' && (
                        <div className="text-[11px] font-semibold text-amber-700 mt-0.5">
                          {isHi ? 'ब्रांड नियम बदले — समीक्षा आवश्यक' : 'Brand rules changed'}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{inv.supplierName}</td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {formatUnambiguousDate(inv.invoiceDate, language)}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{inv.lineCount}</td>
                    <td className="px-4 py-3 font-semibold text-slate-800">
                      {formatPrintedTotal(inv.printedTableTotalPaise)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        {statusBadge(inv.status)}
                        {inv.status === 'DRAFT' && inv.checksSummary?.hasBlockingErrors && (
                          <span
                            title={isHi ? 'जांच चेतावनी लंबित' : 'Blocking checks pending'}
                            className="text-red-600"
                          >
                            <AlertTriangle className="w-4 h-4" />
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {inv.status === 'DRAFT' && (
                          <button
                            type="button"
                            onClick={() => {
                              setDiscardTarget(inv);
                              setDiscardReason('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-600 text-xs font-semibold hover:bg-red-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {isHi ? 'ड्राफ्ट हटाएं' : 'Discard draft'}
                          </button>
                        )}
                        <Link
                          href={`/d/inward/${inv.id}`}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 text-[#17307A] text-xs font-semibold hover:bg-blue-50"
                        >
                          {inv.status === 'DRAFT'
                            ? isHi
                              ? 'समीक्षा करें'
                              : 'Review'
                            : isHi
                            ? 'विवरण देखें'
                            : 'View'}
                          <ChevronRight className="w-3.5 h-3.5" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-3">
            {invoices.map((inv) => (
              <div
                key={inv.id}
                className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/d/inward/${inv.id}`} className="flex-1">
                    <div className="font-bold text-[#17307A] text-base">{inv.referenceNumber}</div>
                    <div className="text-xs text-slate-600">{inv.supplierName}</div>
                  </Link>
                  {statusBadge(inv.status)}
                </div>
                <div className="flex items-center justify-between text-xs text-slate-600 pt-1 border-t border-slate-100">
                  <span>{formatUnambiguousDate(inv.invoiceDate, language)}</span>
                  <span>
                    {inv.lineCount} {isHi ? 'आइटम' : 'lines'}
                  </span>
                  <span className="font-bold text-slate-800">
                    {formatPrintedTotal(inv.printedTableTotalPaise)}
                  </span>
                </div>
                {inv.status === 'DRAFT' && (
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        setDiscardTarget(inv);
                        setDiscardReason('');
                      }}
                      className="text-xs font-semibold text-red-600 hover:underline flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {isHi ? 'ड्राफ्ट हटाएं' : 'Discard draft'}
                    </button>
                    <Link
                      href={`/d/inward/${inv.id}`}
                      className="text-xs font-bold text-[#17307A]"
                    >
                      {isHi ? 'समीक्षा करें →' : 'Review →'}
                    </Link>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Discard Draft Modal (A7) */}
      {discardTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 max-w-md w-full shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#17307A]">
              {isHi ? 'ड्राफ्ट बिल हटाएं' : 'Discard Draft Invoice'}
            </h3>
            <p className="text-xs text-slate-600">
              {isHi
                ? `संदर्भ संख्या "${discardTarget.referenceNumber}" हटाने का कारण लिखें (ऑडिट लॉग में सहेजा जाएगा):`
                : `Enter a reason to discard draft "${discardTarget.referenceNumber}" (recorded in audit log):`}
            </p>
            <form onSubmit={handleDiscardSubmit} className="space-y-3">
              <input
                type="text"
                required
                minLength={3}
                value={discardReason}
                onChange={(e) => setDiscardReason(e.target.value)}
                placeholder={isHi ? 'उदा. गलत लेआउट या पुराना ड्राफ्ट' : 'e.g. Wrong layout or superseded draft'}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDiscardTarget(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  {isHi ? 'रद्द करें' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={discarding || discardReason.trim().length < 3}
                  className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
                >
                  {discarding
                    ? isHi
                      ? 'हटाया जा रहा है...'
                      : 'Discarding...'
                    : isHi
                    ? 'ड्राफ्ट हटाएं'
                    : 'Confirm Discard'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
