'use client';

import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { useLanguage } from '@/lib/i18n/context';
import { isDemoUpi } from '@/lib/services/upi-validator';
import { calculateGstForBill } from '@/lib/services/gst';
import {
  Printer,
  Share2,
  ArrowLeft,
  CheckCircle2,
  Clock,
  AlertCircle,
  Building2,
  Store,
  QrCode,
  Download,
  Send,
  FileSpreadsheet,
  FileText,
  BadgeCheck,
  Check,
  ExternalLink,
} from 'lucide-react';

export interface BillItemLine {
  id: string;
  name: string;
  hindiName?: string | null;
  unit: string;
  quantity: number;
  ratePaise: number;
  totalPaise: number;
  categoryName?: string | null;
  subGroup?: string | null;
  hsnCode?: string | null;
  gstRatePercent?: number | null;
}

export interface BillData {
  id: string;
  billNumber: string;
  orderNumber: string;
  version?: number;
  createdAt: string;
  status: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID';
  totalPaise: number;
  paidAmountPaise: number;
  upiReference?: string | null;
  upiString?: string | null;
  sentToRetailerAt?: string | null;
  tenant: {
    name: string;
    ownerName: string;
    phone?: string | null;
    address?: string | null;
    gstin?: string | null;
    enableGst?: boolean;
    upiId: string;
  };
  shop: {
    id?: string;
    name: string;
    ownerName: string;
    shopNumber: string;
    phone: string;
    address: string;
    areaName: string;
  };
  lines: BillItemLine[];
}

interface Props {
  bill: BillData;
}

export default function BillView({ bill }: Props) {
  const { language } = useLanguage();
  const [gstMode, setGstMode] = useState<'GST_INVOICE' | 'STANDARD_BILL'>(
    bill.tenant.enableGst ? 'GST_INVOICE' : 'STANDARD_BILL'
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [sentAt, setSentAt] = useState<string | null>(bill.sentToRetailerAt || null);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [sendSuccessToast, setSendSuccessToast] = useState<boolean>(false);

  const formatRupees = (paise: number) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2,
    }).format(paise / 100);
  };

  // Compute GST breakdown across all line items
  const gstCalc = useMemo(() => {
    return calculateGstForBill(bill.lines);
  }, [bill.lines]);

  const standardSubtotalPaise = bill.lines.reduce((acc, l) => acc + l.totalPaise, 0);

  // Active total depending on selected mode
  const activeTotalPaise =
    gstMode === 'GST_INVOICE' ? gstCalc.grandTotalPaise : standardSubtotalPaise;

  const remainingDuePaise = Math.max(0, activeTotalPaise - bill.paidAmountPaise);

  // Generate UPI QR Code dynamically based on active total amount
  useEffect(() => {
    const upiUri = `upi://pay?pa=${encodeURIComponent(bill.tenant.upiId)}&pn=${encodeURIComponent(
      bill.tenant.name
    )}&am=${(activeTotalPaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(
      `Bill ${bill.billNumber}`
    )}&tr=${encodeURIComponent(bill.upiReference || bill.billNumber)}`;

    QRCode.toDataURL(upiUri, {
      width: 240,
      margin: 1.5,
      color: {
        dark: '#17307A',
        light: '#FFFFFF',
      },
    })
      .then((url) => setQrDataUrl(url))
      .catch((err) => console.error('QR generation error:', err));
  }, [bill, activeTotalPaise]);

  const handlePrint = () => {
    window.print();
  };

  const handleShare = () => {
    if (navigator.share) {
      navigator
        .share({
          title: `Bill ${bill.billNumber} - ${bill.tenant.name}`,
          text: `Wholesale Bill ${bill.billNumber} for ${bill.shop.name}: Total ${formatRupees(
            activeTotalPaise
          )}. UPI Pay: ${bill.tenant.upiId}`,
          url: window.location.href,
        })
        .catch(() => {});
    } else {
      navigator.clipboard.writeText(window.location.href);
      alert(language === 'hi' ? 'बिल लिंक कॉपी कर लिया गया है।' : 'Bill link copied to clipboard.');
    }
  };

  // Explicit Send Bill to Retailer action
  const handleSendToRetailer = async () => {
    setIsSending(true);
    try {
      // 1. Record SENT event in database
      const res = await fetch(`/api/distributor/bills/${bill.id}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gstMode,
          totalPaise: activeTotalPaise,
          sentVia: 'WHATSAPP_LINK',
        }),
      });

      if (res.ok) {
        const data = await res.json();
        setSentAt(data.sentAt || new Date().toISOString());
        setSendSuccessToast(true);
        setTimeout(() => setSendSuccessToast(false), 4000);
      }
    } catch (err) {
      console.error('Failed to log send event:', err);
    } finally {
      setIsSending(false);
    }

    // 2. Open WhatsApp with formatted invoice details
    const cleanPhone = bill.shop.phone.replace(/\D/g, '');
    const billTypeStr =
      gstMode === 'GST_INVOICE'
        ? language === 'hi' ? 'कर चालान' : 'Tax Invoice'
        : language === 'hi' ? 'थोक बिल' : 'Wholesale Bill';

    const textLines = [
      `*${billTypeStr} - ${bill.tenant.name}*`,
      `Bill: ${bill.billNumber} | Order: ${bill.orderNumber}`,
      `Billed To: ${bill.shop.name}`,
      `Total Payable: ${formatRupees(activeTotalPaise)}`,
      `UPI Pay: ${bill.tenant.upiId}`,
      `View & Pay Online: ${window.location.href}`,
    ];

    const waUrl = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(textLines.join('\n'))}`;
    window.open(waUrl, '_blank');
  };

  const gstinDisplay = bill.tenant.gstin || '23AABCV1234F1Z5';

  return (
    <div className="max-w-4xl mx-auto space-y-4 sm:space-y-6">
      {/* Top Actions Bar (Hidden during Print) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
        <Link
          href="/d/orders"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#17307A] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5 text-[#17307A]" />
          <span>{language === 'hi' ? 'ऑर्डर सूची' : 'Back to Orders'}</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {/* Send Bill to Retailer (Distributor Controls When to Send) */}
          <button
            type="button"
            onClick={handleSendToRetailer}
            disabled={isSending}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-semibold text-xs shadow-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
          >
            <Send className="w-3.5 h-3.5 text-white" />
            <span>
              {language === 'hi'
                ? sentAt
                  ? 'पुनः दुकानदार को भेजें'
                  : 'दुकानदार को बिल भेजें'
                : sentAt
                ? 'Re-send to Retailer'
                : 'Send Bill to Retailer'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleShare}
            className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-medium text-xs hover:bg-slate-50 transition-colors shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5 text-slate-500" />
            <span>{language === 'hi' ? 'शेयर करें' : 'Share Bill'}</span>
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="px-3.5 py-1.5 rounded-lg bg-[#17307A] hover:bg-[#11235A] active:scale-95 text-white font-semibold text-xs shadow-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-white" />
            <span>{language === 'hi' ? 'प्रिंट करें' : 'Print Bill'}</span>
          </button>
        </div>
      </div>

      {/* Bill Send Status & Interactive Mode Switcher (Hidden during Print) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-3 sm:p-4 shadow-2xs space-y-3 print:hidden">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              {language === 'hi' ? 'बिल प्रारूप एवं विकल्प' : 'Billing Mode & Options'}
            </span>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                {gstMode === 'GST_INVOICE'
                  ? language === 'hi'
                    ? 'एचएसएन जीएसटी कर चालान'
                    : 'HSN GST Tax Invoice'
                  : language === 'hi'
                  ? 'सामान्य थोक चालान'
                  : 'Standard Delivery Challan'}
              </h3>

              {/* Retailer Dispatch Status Badge */}
              {sentAt ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                  <BadgeCheck className="w-3 h-3 text-emerald-600" />
                  <span>
                    {language === 'hi'
                      ? 'दुकानदार को भेजा गया'
                      : `Sent to Retailer (${new Date(sentAt).toLocaleTimeString('en-IN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })})`}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                  <Clock className="w-3 h-3 text-amber-600" />
                  <span>
                    {language === 'hi'
                      ? 'ड्राफ्ट (दुकानदार को अभी नहीं भेजा गया)'
                      : 'Draft (Not sent to retailer yet)'}
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* Interactive Toggle: Apply HSN GST vs Standard Bill */}
          <div className="grid grid-cols-2 gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setGstMode('GST_INVOICE')}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer border ${
                gstMode === 'GST_INVOICE'
                  ? 'bg-[#17307A] text-white border-[#17307A] shadow-xs'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>{language === 'hi' ? 'एचएसएन जीएसटी चालान' : 'Apply HSN GST'}</span>
            </button>

            <button
              type="button"
              onClick={() => setGstMode('STANDARD_BILL')}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer border ${
                gstMode === 'STANDARD_BILL'
                  ? 'bg-[#17307A] text-white border-[#17307A] shadow-xs'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>{language === 'hi' ? 'सामान्य चालान' : 'Standard Bill'}</span>
            </button>
          </div>
        </div>

        {sendSuccessToast && (
          <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-2 text-xs text-emerald-800 font-medium animate-in fade-in">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              {language === 'hi'
                ? 'बिल का विवरण व्हाट्सएप द्वारा सफलतापूर्वक भेजा गया।'
                : 'Bill link and summary successfully dispatched to retailer via WhatsApp.'}
            </span>
          </div>
        )}
      </div>

      {/* Main Printable Bill Canvas */}
      <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200/90 shadow-sm p-4 sm:p-10 space-y-4 sm:space-y-8 print:p-0 print:border-none print:shadow-none font-sans">
        {/* Header: Distributor Info & Bill Tag */}
        <div className="flex flex-col sm:flex-row justify-between items-start gap-3 sm:gap-4 pb-4 sm:pb-6 border-b border-slate-200">
          <div className="space-y-1">
            <div className="flex items-center gap-2 sm:gap-2.5">
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-[#17307A] text-white font-extrabold flex items-center justify-center text-sm sm:text-lg shadow-2xs print:border print:border-slate-800">
                V
              </div>
              <div>
                <h1 className="text-base sm:text-2xl font-serif font-black text-[#17307A] tracking-tight">
                  {bill.tenant.name}
                </h1>
                <p className="text-[11px] sm:text-xs text-slate-500">
                  Wholesale FMCG, Pharma &amp; Disposables Hub • Ratlam
                </p>
              </div>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-600 max-w-md pt-0.5">
              {bill.tenant.address} • Phone: +91 {bill.tenant.phone}
            </p>
            {gstMode === 'GST_INVOICE' && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span className="text-[10px] sm:text-xs font-mono font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                  GSTIN: {gstinDisplay}
                </span>
                <span className="text-[10px] sm:text-xs font-medium text-slate-500">
                  State: 23 - Madhya Pradesh
                </span>
              </div>
            )}
          </div>

          <div className="text-left sm:text-right space-y-0.5 sm:space-y-1 w-full sm:w-auto">
            <span
              className={`inline-block px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-wider border ${
                gstMode === 'GST_INVOICE'
                  ? 'bg-blue-50 text-[#17307A] border-blue-200'
                  : 'bg-slate-100 text-slate-700 border-slate-200'
              }`}
            >
              {gstMode === 'GST_INVOICE'
                ? language === 'hi'
                  ? 'कर चालान'
                  : 'Tax Invoice'
                : language === 'hi'
                ? 'थोक चालान'
                : 'Delivery Challan'}
            </span>
            <div className="text-base sm:text-lg font-mono font-black text-slate-900 tracking-tight pt-0.5">
              {bill.billNumber}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500">
              {language === 'hi' ? 'तारीख' : 'Date'}:{' '}
              {new Date(bill.createdAt).toLocaleDateString('en-IN', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              })}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500">
              {language === 'hi' ? 'ऑर्डर' : 'Order'}: <span className="font-mono">{bill.orderNumber}</span>
            </div>
          </div>
        </div>

        {/* Bill To & Status Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-6 bg-slate-50/70 p-3 sm:p-5 rounded-xl sm:rounded-2xl border border-slate-200/80">
          <div className="space-y-1 text-xs">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              {language === 'hi' ? 'दुकानदार का विवरण' : 'Billed To'}
            </span>
            <div className="text-base font-bold text-slate-900 flex items-center gap-1.5">
              <Store className="w-4 h-4 text-slate-500" />
              <span>{bill.shop.name}</span>
            </div>
            <div className="text-slate-600">
              {language === 'hi' ? 'मालिक:' : 'Prop:'} <strong className="text-slate-800">{bill.shop.ownerName}</strong> ({bill.shop.shopNumber})
            </div>
            <div className="text-slate-500">
              {language === 'hi' ? 'बाज़ार क्षेत्र:' : 'Area:'} {bill.shop.areaName} • Ratlam
            </div>
            <div className="text-slate-500">
              {language === 'hi' ? 'फोन:' : 'Phone:'} +91 {bill.shop.phone}
            </div>
            {gstMode === 'GST_INVOICE' && (
              <div className="text-[10px] text-slate-500 pt-0.5 font-medium">
                Supply: Intra-State (Madhya Pradesh - Code 23)
              </div>
            )}
          </div>

          <div className="space-y-2 text-xs sm:text-right flex flex-col sm:items-end justify-between">
            <div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                {language === 'hi' ? 'भुगतान स्थिति' : 'Payment Status'}
              </span>
              <div className="pt-1">
                {bill.status === 'PAID' ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{language === 'hi' ? 'पूर्ण भुगतान' : 'PAID IN FULL'}</span>
                  </span>
                ) : bill.status === 'PARTIALLY_PAID' ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 text-amber-800 text-xs font-bold border border-amber-200">
                    <Clock className="w-3.5 h-3.5" />
                    <span>{language === 'hi' ? 'आंशिक भुगतान' : 'PARTIALLY PAID'}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-50 text-rose-700 text-xs font-bold border border-rose-200">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>{language === 'hi' ? 'बकाया भुगतान' : 'PAYMENT DUE'}</span>
                  </span>
                )}
              </div>
            </div>

            <div className="text-xs text-slate-500">
              Settlement UPI: <span className="font-mono font-bold text-slate-700">{bill.tenant.upiId}</span>
            </div>
          </div>
        </div>

        {/* Itemised Lines Table */}
        <div className="space-y-2">
          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            {gstMode === 'GST_INVOICE' ? (
              /* GST Tax Invoice Line Items Table */
              <table className="w-full text-left text-xs">
                <thead className="bg-[#17307A] text-white uppercase text-[10px] font-bold tracking-wider">
                  <tr>
                    <th className="p-2.5 w-10 text-center">#</th>
                    <th className="p-2.5">{language === 'hi' ? 'सामग्री विवरण' : 'Item Description'}</th>
                    <th className="p-2.5 text-center">{language === 'hi' ? 'एचएसएन' : 'HSN'}</th>
                    <th className="p-2.5 text-center">{language === 'hi' ? 'जीएसटी' : 'GST'}</th>
                    <th className="p-2.5 text-center">{language === 'hi' ? 'इकाई' : 'Unit'}</th>
                    <th className="p-2.5 text-center">{language === 'hi' ? 'मात्रा' : 'Qty'}</th>
                    <th className="p-2.5 text-right">{language === 'hi' ? 'दर' : 'Rate (PTR)'}</th>
                    <th className="p-2.5 text-right">{language === 'hi' ? 'कर योग्य' : 'Taxable'}</th>
                    <th className="p-2.5 text-right">{language === 'hi' ? 'केन्द्रीय कर' : 'CGST'}</th>
                    <th className="p-2.5 text-right">{language === 'hi' ? 'राज्य कर' : 'SGST'}</th>
                    <th className="p-2.5 text-right">{language === 'hi' ? 'कुल राशि' : 'Amount'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                  {gstCalc.taxLines.map((line, idx) => (
                    <tr key={line.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="p-2.5 text-center text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                      <td className="p-2.5 font-semibold text-slate-900">
                        <div>{line.name}</div>
                        {line.hindiName && (
                          <div className="text-[11px] text-slate-400 font-normal">{line.hindiName}</div>
                        )}
                      </td>
                      <td className="p-2.5 text-center font-mono text-[11px] font-bold text-slate-600">
                        {line.hsnCode}
                      </td>
                      <td className="p-2.5 text-center font-mono text-[11px] text-blue-700 font-semibold">
                        {line.gstRatePercent}%
                      </td>
                      <td className="p-2.5 text-center uppercase text-slate-500 text-[11px] font-bold">
                        {line.unit}
                      </td>
                      <td className="p-2.5 text-center font-bold text-slate-900">{line.quantity}</td>
                      <td className="p-2.5 text-right font-mono text-slate-600">{formatRupees(line.ratePaise)}</td>
                      <td className="p-2.5 text-right font-mono text-slate-700">
                        {formatRupees(line.taxableAmountPaise)}
                      </td>
                      <td className="p-2.5 text-right font-mono text-slate-500 text-[11px]">
                        {formatRupees(line.cgstPaise)}
                      </td>
                      <td className="p-2.5 text-right font-mono text-slate-500 text-[11px]">
                        {formatRupees(line.sgstPaise)}
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold text-slate-900">
                        {formatRupees(line.lineTotalPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              /* Standard Wholesale Bill Lines Table */
              <table className="w-full text-left text-xs">
                <thead className="bg-[#17307A] text-white uppercase text-[10px] font-bold tracking-wider">
                  <tr>
                    <th className="p-3 w-12 text-center">#</th>
                    <th className="p-3">{language === 'hi' ? 'वस्तु का नाम' : 'Item Description'}</th>
                    <th className="p-3 text-center">{language === 'hi' ? 'इकाई' : 'Unit'}</th>
                    <th className="p-3 text-center">{language === 'hi' ? 'मात्रा' : 'Qty'}</th>
                    <th className="p-3 text-right">{language === 'hi' ? 'थोक दर' : 'Rate (PTR)'}</th>
                    <th className="p-3 text-right">{language === 'hi' ? 'कुल राशि' : 'Amount'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                  {bill.lines.map((line, idx) => (
                    <tr key={line.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="p-3 text-center text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                      <td className="p-3 font-semibold text-slate-900">
                        <div>{line.name}</div>
                        {line.hindiName && (
                          <div className="text-[11px] text-slate-400 font-normal">{line.hindiName}</div>
                        )}
                      </td>
                      <td className="p-3 text-center uppercase text-slate-500 text-[11px] font-bold">
                        {line.unit}
                      </td>
                      <td className="p-3 text-center font-bold text-slate-900">{line.quantity}</td>
                      <td className="p-3 text-right font-mono text-slate-600">{formatRupees(line.ratePaise)}</td>
                      <td className="p-3 text-right font-mono font-bold text-slate-900">
                        {formatRupees(line.totalPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* GSTR-1 HSN Tax Breakdown Box (Only shown in GST Mode) */}
        {gstMode === 'GST_INVOICE' && (
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#17307A] uppercase tracking-wider flex items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#17307A]" />
                <span>
                  {language === 'hi'
                    ? 'एचएसएन कर विवरण'
                    : 'HSN Tax Breakdown (GSTR-1 Compliant)'}
                </span>
              </span>
              <span className="text-[10px] text-slate-500">
                CGST 50% + SGST 50% Intra-State Split
              </span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs bg-slate-50/40">
                <thead className="bg-slate-100 text-slate-700 uppercase text-[9px] font-bold tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="p-2 text-center w-20">{language === 'hi' ? 'एचएसएन' : 'HSN Code'}</th>
                    <th className="p-2">{language === 'hi' ? 'श्रेणी' : 'Category / Description'}</th>
                    <th className="p-2 text-right">{language === 'hi' ? 'कर योग्य मूल्य' : 'Taxable Value'}</th>
                    <th className="p-2 text-right">{language === 'hi' ? 'केन्द्रीय कर' : 'CGST Amount'}</th>
                    <th className="p-2 text-right">{language === 'hi' ? 'राज्य कर' : 'SGST Amount'}</th>
                    <th className="p-2 text-right">{language === 'hi' ? 'कुल कर' : 'Total Tax'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 font-medium text-slate-700">
                  {gstCalc.hsnSummary.map((group) => (
                    <tr key={`${group.hsnCode}_${group.gstRatePercent}`} className="hover:bg-slate-50">
                      <td className="p-2 text-center font-mono font-bold text-slate-800">
                        {group.hsnCode}
                      </td>
                      <td className="p-2 text-slate-600">
                        {language === 'hi' ? group.descriptionHi : group.descriptionEn} ({group.gstRatePercent}%)
                      </td>
                      <td className="p-2 text-right font-mono text-slate-800 font-semibold">
                        {formatRupees(group.taxableAmountPaise)}
                      </td>
                      <td className="p-2 text-right font-mono text-slate-600">
                        {formatRupees(group.cgstPaise)} ({group.cgstRatePercent}%)
                      </td>
                      <td className="p-2 text-right font-mono text-slate-600">
                        {formatRupees(group.sgstPaise)} ({group.sgstRatePercent}%)
                      </td>
                      <td className="p-2 text-right font-mono font-bold text-slate-900">
                        {formatRupees(group.totalTaxPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-100/80 border-t border-slate-200 font-bold text-slate-800 text-xs">
                  <tr>
                    <td colSpan={2} className="p-2 text-right text-slate-600">
                      {language === 'hi' ? 'कर योग' : 'Tax Summary Total:'}
                    </td>
                    <td className="p-2 text-right font-mono text-slate-900">
                      {formatRupees(gstCalc.taxableSubtotalPaise)}
                    </td>
                    <td className="p-2 text-right font-mono text-slate-700">
                      {formatRupees(gstCalc.totalCgstPaise)}
                    </td>
                    <td className="p-2 text-right font-mono text-slate-700">
                      {formatRupees(gstCalc.totalSgstPaise)}
                    </td>
                    <td className="p-2 text-right font-mono text-[#17307A]">
                      {formatRupees(gstCalc.grandTaxPaise)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Demo UPI Warning Banner */}
        {isDemoUpi(bill.tenant.upiId) && (
          <div className="p-2.5 sm:p-3.5 bg-amber-50/90 border border-amber-300 rounded-xl sm:rounded-2xl flex items-start gap-2 sm:gap-2.5 text-[11px] sm:text-xs text-amber-900 shadow-2xs">
            <AlertCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong className="block font-bold">
                {language === 'hi' ? 'डेमो भुगतान चेतावनी (परीक्षण मोड)' : 'Demo UPI Warning (Test Mode Only)'}
              </strong>
              <span className="text-amber-800">
                {language === 'hi'
                  ? `वितरक भुगतान आईडी "${bill.tenant.upiId}" केवल परीक्षण के लिए है। यह कोड वास्तविक बैंक भुगतान स्वीकार नहीं कर सकता।`
                  : `Distributor UPI ID "${bill.tenant.upiId}" is a simulated test handle. This QR code cannot process real bank settlements.`}
              </span>
            </div>
          </div>
        )}

        {/* Totals & Fixed-Amount UPI QR Section */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-8 items-start pt-3 sm:pt-4 border-t border-slate-200">
          {/* Left: Fixed-Amount UPI QR Code */}
          <div className="p-3 sm:p-5 rounded-xl sm:rounded-2xl border border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row items-center gap-3 sm:gap-5">
            <div className="bg-white p-2 rounded-xl border border-slate-200/90 shadow-2xs shrink-0">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="UPI Payment QR Code" className="w-28 h-28 sm:w-36 sm:h-36 object-contain" />
              ) : (
                <div className="w-28 h-28 sm:w-36 sm:h-36 bg-slate-100 rounded-lg flex items-center justify-center text-slate-400 text-xs">
                  Loading QR...
                </div>
              )}
            </div>

            <div className="space-y-1 text-center sm:text-left">
              <div className="font-extrabold text-xs text-[#17307A] flex items-center justify-center sm:justify-start gap-1.5">
                <QrCode className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#17307A]" />
                <span>{language === 'hi' ? 'निश्चित राशि भुगतान कोड' : 'Fixed-Amount UPI QR'}</span>
              </div>
              <p className="text-[10px] sm:text-[11px] text-slate-500 leading-relaxed">
                {language === 'hi'
                  ? 'किसी भी भुगतान ऐप से स्कैन करके सटीक बिल राशि का तुरंत भुगतान करें।'
                  : 'Scan with any UPI application (GPay, PhonePe, Paytm). The exact bill amount is pre-filled.'}
              </p>
              <div className="pt-0.5">
                <span className="text-[10px] sm:text-[11px] font-mono font-bold text-slate-800 block">
                  VPA: {bill.tenant.upiId}
                </span>
                <span className="text-[9px] sm:text-[10px] text-slate-400 block font-mono">
                  Ref: {bill.upiReference || bill.billNumber}
                </span>
                <div className="mt-1 font-mono font-extrabold text-xs text-[#17307A]">
                  {formatRupees(activeTotalPaise)}
                </div>
              </div>
            </div>
          </div>

          {/* Right: Totals Calculation Summary */}
          <div className="space-y-2 sm:space-y-3 bg-slate-50 p-3 sm:p-5 rounded-xl sm:rounded-2xl border border-slate-200">
            {gstMode === 'GST_INVOICE' ? (
              /* GST Totals Breakdown */
              <>
                <div className="flex justify-between items-center text-xs text-slate-600">
                  <span>{language === 'hi' ? 'कर योग्य मूल्य' : 'Taxable Subtotal'}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatRupees(gstCalc.taxableSubtotalPaise)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-xs text-slate-600">
                  <span>{language === 'hi' ? 'केन्द्रीय कर' : 'Central Tax (CGST)'}</span>
                  <span className="font-mono font-semibold text-slate-800">
                    +{formatRupees(gstCalc.totalCgstPaise)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-xs text-slate-600">
                  <span>{language === 'hi' ? 'राज्य कर' : 'State Tax (SGST)'}</span>
                  <span className="font-mono font-semibold text-slate-800">
                    +{formatRupees(gstCalc.totalSgstPaise)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-xs font-semibold text-blue-700 bg-blue-50/80 px-2 py-1 rounded">
                  <span>{language === 'hi' ? 'कुल कर राशि' : 'Total GST Amount'}</span>
                  <span className="font-mono">
                    +{formatRupees(gstCalc.grandTaxPaise)}
                  </span>
                </div>

                <div className="pt-2 border-t border-slate-300 flex justify-between items-center text-sm font-black text-slate-900">
                  <span className="text-base text-[#17307A] font-serif">
                    {language === 'hi' ? 'कुल देय राशि' : 'Total Invoice Amount'}
                  </span>
                  <span className="text-lg font-mono font-black text-[#17307A]">
                    {formatRupees(activeTotalPaise)}
                  </span>
                </div>
              </>
            ) : (
              /* Standard Wholesale Bill Totals */
              <>
                <div className="flex justify-between items-center text-xs text-slate-600">
                  <span>{language === 'hi' ? 'सामान का योग' : 'Item Subtotal'}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatRupees(standardSubtotalPaise)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-xs text-emerald-700">
                  <span>{language === 'hi' ? 'योजना बचत' : 'Scheme Savings'}</span>
                  <span className="font-mono font-bold">
                    -{formatRupees(Math.max(0, standardSubtotalPaise - bill.totalPaise))}
                  </span>
                </div>

                <div className="pt-2 border-t border-slate-300 flex justify-between items-center text-sm font-black text-slate-900">
                  <span className="text-base text-[#17307A] font-serif">
                    {language === 'hi' ? 'कुल देय राशि' : 'Total Amount Due'}
                  </span>
                  <span className="text-lg font-mono font-black text-[#17307A]">
                    {formatRupees(activeTotalPaise)}
                  </span>
                </div>
              </>
            )}

            {bill.paidAmountPaise > 0 && (
              <div className="pt-2 border-t border-slate-200 space-y-1 text-xs">
                <div className="flex justify-between items-center text-emerald-700 font-semibold">
                  <span>{language === 'hi' ? 'प्राप्त भुगतान' : 'Amount Paid'}</span>
                  <span className="font-mono">{formatRupees(bill.paidAmountPaise)}</span>
                </div>
                <div className="flex justify-between items-center text-rose-700 font-bold">
                  <span>{language === 'hi' ? 'शेष बकाया' : 'Remaining Balance'}</span>
                  <span className="font-mono">{formatRupees(remainingDuePaise)}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Terms */}
        <div className="pt-6 border-t border-slate-200 text-center text-[10px] text-slate-400 space-y-1">
          <p>
            {language === 'hi'
              ? 'यह कंप्यूटर जनरेटेड थोक इनवॉइस है। माल प्राप्त होने पर 48 घंटे के भीतर किसी भी टूट-फूट की रिपोर्ट करें।'
              : 'This is a computer generated commercial invoice. Please report any transit breakage within 48 hours.'}
          </p>
          <p className="font-semibold text-slate-500">
            {bill.tenant.name} • Krishi Upaj Mandi, Ratlam (M.P.)
          </p>
        </div>
      </div>
    </div>
  );
}
