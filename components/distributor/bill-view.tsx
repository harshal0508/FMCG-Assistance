'use client';

import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { useLanguage } from '@/lib/i18n/context';
import { calculateGstForBill } from '@/lib/services/gst';
import {
  Printer,
  Share2,
  ArrowLeft,
  CheckCircle2,
  Clock,
  AlertCircle,
  Store,
  QrCode,
  Send,
  FileSpreadsheet,
  FileText,
  BadgeCheck,
  IndianRupee,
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
  initialGstMode?: 'GST_INVOICE' | 'STANDARD_BILL';
  initialQrDataUrl?: string;
  initialIsRetailerView?: boolean;
}

export default function BillView({
  bill,
  initialGstMode,
  initialQrDataUrl,
  initialIsRetailerView,
}: Props) {
  const { language } = useLanguage();
  const [gstMode, setGstMode] = useState<'GST_INVOICE' | 'STANDARD_BILL'>(
    initialGstMode || (bill.tenant.enableGst ? 'GST_INVOICE' : 'STANDARD_BILL')
  );
  const [isRetailerView, setIsRetailerView] = useState<boolean>(initialIsRetailerView || false);
  const [qrDataUrl, setQrDataUrl] = useState<string>(initialQrDataUrl || '');
  const [sentAt, setSentAt] = useState<string | null>(bill.sentToRetailerAt || null);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [sendSuccessToast, setSendSuccessToast] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('view') === 'retailer' || sp.get('source') === 'retailer') {
        setIsRetailerView(true);
      }
      if (sp.get('mode') === 'gst') {
        setGstMode('GST_INVOICE');
      } else if (sp.get('mode') === 'standard') {
        setGstMode('STANDARD_BILL');
      }
    }
  }, []);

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
      width: 180,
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

  const getRetailerShareUrl = () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const mode = gstMode === 'GST_INVOICE' ? 'gst' : 'standard';
    return `${origin}/d/bills/${bill.id}?view=retailer&mode=${mode}`;
  };

  const handleShare = () => {
    const shareUrl = getRetailerShareUrl();
    if (navigator.share) {
      navigator
        .share({
          title: `Bill ${bill.billNumber} - ${bill.tenant.name}`,
          text: `Wholesale Bill ${bill.billNumber} for ${bill.shop.name}: Total ${formatRupees(
            activeTotalPaise
          )}. UPI Pay: ${bill.tenant.upiId}`,
          url: shareUrl,
        })
        .catch(() => {});
    } else {
      navigator.clipboard.writeText(shareUrl);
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

    const shareUrl = getRetailerShareUrl();

    const textLines = [
      `*${billTypeStr} - ${bill.tenant.name}*`,
      `Bill: ${bill.billNumber} | Order: ${bill.orderNumber}`,
      `Billed To: ${bill.shop.name}`,
      `Total Payable: ${formatRupees(activeTotalPaise)}`,
      `UPI Pay: ${bill.tenant.upiId}`,
      `View & Pay Online: ${shareUrl}`,
    ];

    const waUrl = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(textLines.join('\n'))}`;
    window.open(waUrl, '_blank');
  };

  const gstinDisplay = bill.tenant.gstin || '23AABCV1234F1Z5';

  return (
    <div className="max-w-4xl mx-auto space-y-3 sm:space-y-5">
      {/* Top Controls Toolbar (Hidden during Print) */}
      <div className="space-y-2.5 print:hidden">
        {isRetailerView ? (
          <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-slate-200 shadow-2xs">
            <div>
              <div className="font-bold text-xs sm:text-sm text-[#17307A]">{bill.tenant.name}</div>
              <div className="text-[10px] sm:text-[11px] text-slate-500">
                {language === 'hi' ? 'थोक बिल एवं डिजिटल भुगतान' : 'Wholesale Invoice & Online Payment'}
              </div>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 flex items-center gap-1 shadow-2xs cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-[#17307A]" />
                <span>{language === 'hi' ? 'प्रिंट' : 'Print'}</span>
              </button>
              <button
                type="button"
                onClick={handleShare}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 flex items-center gap-1 shadow-2xs cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 text-[#17307A]" />
                <span>{language === 'hi' ? 'शेयर' : 'Share'}</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Navigation & Action Header */}
            <div className="flex items-center justify-between gap-2">
              <Link
                href="/d/orders"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] sm:text-xs font-semibold text-slate-700 transition-colors shadow-2xs shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[#17307A]" />
                <span>{language === 'hi' ? 'ऑर्डर सूची' : 'Orders'}</span>
              </Link>

              <div className="flex items-center gap-1.5 sm:gap-2">
                {/* Send Bill to Retailer */}
                <button
                  type="button"
                  onClick={handleSendToRetailer}
                  disabled={isSending}
                  className="px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-semibold text-[11px] sm:text-xs shadow-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-60 shrink-0"
                >
                  <Send className="w-3 h-3 text-white" />
                  <span>
                    {language === 'hi'
                      ? sentAt
                        ? 'पुनः भेजें'
                        : 'दुकानदार को भेजें'
                      : sentAt
                      ? 'Re-send Bill'
                      : 'Send Bill'}
                  </span>
                </button>

                {/* Share Bill */}
                <button
                  type="button"
                  onClick={handleShare}
                  className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-medium text-[11px] sm:text-xs hover:bg-slate-50 transition-colors shadow-2xs flex items-center justify-center gap-1 cursor-pointer shrink-0"
                  title={language === 'hi' ? 'शेयर करें' : 'Share Bill'}
                >
                  <Share2 className="w-3.5 h-3.5 text-slate-600" />
                  <span className="hidden sm:inline">{language === 'hi' ? 'शेयर' : 'Share'}</span>
                </button>

                {/* Print Bill */}
                <button
                  type="button"
                  onClick={handlePrint}
                  className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg bg-[#17307A] hover:bg-[#11235A] active:scale-95 text-white font-semibold text-[11px] sm:text-xs shadow-xs flex items-center justify-center gap-1 transition-all cursor-pointer shrink-0"
                  title={language === 'hi' ? 'प्रिंट करें' : 'Print Bill'}
                >
                  <Printer className="w-3.5 h-3.5 text-white" />
                  <span className="hidden sm:inline">{language === 'hi' ? 'प्रिंट' : 'Print'}</span>
                </button>
              </div>
            </div>

            {/* Unified Mode Switcher & Status Card */}
            <div className="bg-white rounded-xl border border-slate-200/90 p-2.5 sm:p-3.5 shadow-2xs space-y-2.5">
              {/* Status Row */}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-slate-400 block leading-tight">
                    {language === 'hi' ? 'बिल प्रारूप' : 'Billing Mode'}
                  </span>
                  <div className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                    {gstMode === 'GST_INVOICE'
                      ? language === 'hi'
                        ? 'एचएसएन जीएसटी कर चालान'
                        : 'HSN GST Tax Invoice'
                      : language === 'hi'
                      ? 'सामान्य थोक चालान'
                      : 'Standard Delivery Challan'}
                  </div>
                </div>

                {/* Retailer Dispatch Status Badge */}
                <div className="shrink-0">
                  {sentAt ? (
                    <span className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold whitespace-nowrap">
                      <BadgeCheck className="w-3 h-3 text-emerald-600 shrink-0" />
                      <span>
                        {language === 'hi'
                          ? 'दुकानदार को भेजा गया'
                          : `Sent (${new Date(sentAt).toLocaleTimeString('en-IN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })})`}
                      </span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold whitespace-nowrap">
                      <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                      <span>
                        {language === 'hi'
                          ? 'ड्राफ्ट (भेजा नहीं गया)'
                          : 'Draft (Not sent yet)'}
                      </span>
                    </span>
                  )}
                </div>
              </div>

              {/* Segmented Switcher Control */}
              <div className="grid grid-cols-2 p-1 bg-slate-100/90 rounded-lg border border-slate-200/60 gap-1">
                <button
                  type="button"
                  onClick={() => setGstMode('GST_INVOICE')}
                  className={`py-1.5 px-2 rounded-md text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    gstMode === 'GST_INVOICE'
                      ? 'bg-white text-[#17307A] shadow-xs border border-slate-200/80 font-bold'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                  }`}
                >
                  <FileSpreadsheet className={`w-3.5 h-3.5 shrink-0 ${gstMode === 'GST_INVOICE' ? 'text-[#17307A]' : 'text-slate-400'}`} />
                  <span className="truncate">{language === 'hi' ? 'एचएसएन जीएसटी चालान' : 'Apply HSN GST'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setGstMode('STANDARD_BILL')}
                  className={`py-1.5 px-2 rounded-md text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    gstMode === 'STANDARD_BILL'
                      ? 'bg-white text-[#17307A] shadow-xs border border-slate-200/80 font-bold'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                  }`}
                >
                  <FileText className={`w-3.5 h-3.5 shrink-0 ${gstMode === 'STANDARD_BILL' ? 'text-[#17307A]' : 'text-slate-400'}`} />
                  <span className="truncate">{language === 'hi' ? 'सामान्य चालान' : 'Standard Bill'}</span>
                </button>
              </div>

              {sendSuccessToast && (
                <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-1.5 text-[11px] sm:text-xs text-emerald-800 font-medium animate-in fade-in">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>
                    {language === 'hi'
                      ? 'बिल का विवरण व्हाट्सएप द्वारा सफलतापूर्वक भेजा गया।'
                      : 'Bill link and summary successfully dispatched to retailer via WhatsApp.'}
                  </span>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Main Printable Bill Canvas */}
      <div className="bg-white rounded-xl sm:rounded-2xl border border-slate-200/90 shadow-xs p-3 sm:p-8 space-y-3 sm:space-y-5 font-sans print:border-none print:shadow-none print:p-0 print:rounded-none">
        {/* Header: Distributor Info & Bill Tag */}
        <div className="flex flex-col sm:flex-row justify-between items-start gap-2.5 sm:gap-4 pb-2.5 sm:pb-4 border-b border-slate-200">
          <div className="space-y-0.5 min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#17307A] text-white font-bold flex items-center justify-center text-xs shadow-2xs print:border print:border-slate-800 shrink-0">
                V
              </div>
              <div className="min-w-0">
                <h1 className="text-xs sm:text-lg font-bold text-[#17307A] tracking-tight truncate">
                  {bill.tenant.name}
                </h1>
                <p className="text-[10px] sm:text-xs text-slate-500 truncate">
                  Wholesale FMCG, Pharma &amp; Disposables Hub • Ratlam
                </p>
              </div>
            </div>
            <p className="text-[10px] sm:text-xs text-slate-600 max-w-md pt-0.5">
              {bill.tenant.address} • Phone: +91 {bill.tenant.phone}
            </p>
            {gstMode === 'GST_INVOICE' && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[9px] sm:text-[10px] font-mono font-bold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                  GSTIN: {gstinDisplay}
                </span>
                <span className="text-[9px] sm:text-[10px] font-medium text-slate-500">
                  State: 23 - Madhya Pradesh
                </span>
              </div>
            )}
          </div>

          <div className="text-left sm:text-right space-y-0.5 shrink-0 w-full sm:w-auto pt-1 sm:pt-0 border-t sm:border-t-0 border-slate-100">
            <span
              className={`inline-block px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider border ${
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
            <div className="text-xs sm:text-sm font-mono font-bold text-slate-900 tracking-tight whitespace-nowrap">
              {bill.billNumber}
            </div>
            <div className="text-[10px] sm:text-xs text-slate-500 whitespace-nowrap">
              {language === 'hi' ? 'तारीख' : 'Date'}:{' '}
              {new Date(bill.createdAt).toLocaleDateString('en-IN', {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              })}
            </div>
            <div className="text-[10px] sm:text-xs text-slate-500 whitespace-nowrap">
              {language === 'hi' ? 'ऑर्डर' : 'Order'}: <span className="font-mono">{bill.orderNumber}</span>
            </div>
          </div>
        </div>

        {/* Bill To & Status Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-4 bg-slate-50/70 p-2.5 sm:p-3.5 rounded-lg sm:rounded-xl border border-slate-200/80">
          <div className="space-y-0.5 text-[10px] sm:text-xs">
            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">
              {language === 'hi' ? 'दुकानदार का विवरण' : 'Billed To'}
            </span>
            <div className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Store className="w-3.5 h-3.5 text-slate-500" />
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
              <div className="text-[9px] text-slate-500 pt-0.5 font-medium">
                Supply: Intra-State (Madhya Pradesh - Code 23)
              </div>
            )}
          </div>

          <div className="space-y-1 text-[10px] sm:text-xs sm:text-right flex flex-col sm:items-end justify-between">
            <div>
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">
                {language === 'hi' ? 'भुगतान स्थिति' : 'Payment Status'}
              </span>
              <div className="pt-0.5">
                {bill.status === 'PAID' ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[9px] sm:text-[11px] font-bold border border-emerald-200">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>{language === 'hi' ? 'पूर्ण भुगतान' : 'PAID IN FULL'}</span>
                  </span>
                ) : bill.status === 'PARTIALLY_PAID' ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 text-[9px] sm:text-[11px] font-bold border border-amber-200">
                    <Clock className="w-3 h-3" />
                    <span>{language === 'hi' ? 'आंशिक भुगतान' : 'PARTIALLY PAID'}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 text-[9px] sm:text-[11px] font-bold border border-rose-200">
                    <AlertCircle className="w-3 h-3" />
                    <span>{language === 'hi' ? 'बकाया भुगतान' : 'PAYMENT DUE'}</span>
                  </span>
                )}
              </div>
            </div>

            <div className="text-[10px] sm:text-xs text-slate-500">
              Settlement UPI: <span className="font-mono font-bold text-slate-700">{bill.tenant.upiId}</span>
            </div>
          </div>
        </div>

        {/* --- LINE ITEMS: MOBILE CARD VIEW (md:hidden, print:hidden) --- */}
        <div className="md:hidden print:hidden space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 uppercase tracking-wider px-0.5">
            <span>{language === 'hi' ? 'सामग्री विवरण' : 'Items'} ({bill.lines.length})</span>
            <span>{language === 'hi' ? 'राशि' : 'Amount'}</span>
          </div>
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white p-2 space-y-1">
            {gstMode === 'GST_INVOICE'
              ? gstCalc.taxLines.map((line, idx) => (
                  <div key={line.id} className="pt-1.5 first:pt-0 flex items-start justify-between gap-2 text-[10px]">
                    <div className="space-y-0.5 flex-1 min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="text-[9px] text-slate-400 font-mono">#{idx + 1}</span>
                        <span className="font-semibold text-slate-900 truncate">{line.name}</span>
                      </div>
                      {line.hindiName && (
                        <div className="text-[9px] text-slate-400">{line.hindiName}</div>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 text-[9px] text-slate-500 pt-0.5">
                        <span className="font-mono bg-slate-100 px-1 rounded text-slate-700 font-semibold">HSN {line.hsnCode}</span>
                        <span className="text-blue-700 font-semibold">GST {line.gstRatePercent}%</span>
                        <span>{line.quantity} {line.unit} × {formatRupees(line.ratePaise)}</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-bold text-slate-900 font-mono text-[11px]">{formatRupees(line.lineTotalPaise)}</div>
                      <div className="text-[8px] text-slate-400 font-mono">Tax: {formatRupees(line.totalTaxPaise)}</div>
                    </div>
                  </div>
                ))
              : bill.lines.map((line, idx) => (
                  <div key={line.id} className="pt-1.5 first:pt-0 flex items-start justify-between gap-2 text-[10px]">
                    <div className="space-y-0.5 flex-1 min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="text-[9px] text-slate-400 font-mono">#{idx + 1}</span>
                        <span className="font-semibold text-slate-900 truncate">{line.name}</span>
                      </div>
                      {line.hindiName && (
                        <div className="text-[9px] text-slate-400">{line.hindiName}</div>
                      )}
                      <div className="text-[9px] text-slate-500 pt-0.5">
                        <span>{line.quantity} {line.unit} × {formatRupees(line.ratePaise)}</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-bold text-slate-900 font-mono text-[11px]">{formatRupees(line.totalPaise)}</div>
                    </div>
                  </div>
                ))}
          </div>
        </div>

        {/* --- LINE ITEMS: DESKTOP TABLE VIEW (hidden md:block, print:block) --- */}
        <div className="hidden md:block print:block">
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            {gstMode === 'GST_INVOICE' ? (
              /* GST Tax Invoice Line Items Table */
              <table className="w-full text-left text-xs">
                <thead className="bg-[#17307A] text-white uppercase text-[10px] font-bold tracking-wider">
                  <tr>
                    <th className="p-2 w-8 text-center">#</th>
                    <th className="p-2">{language === 'hi' ? 'सामग्री विवरण' : 'Item Description'}</th>
                    <th className="p-2 text-center">{language === 'hi' ? 'एचएसएन' : 'HSN'}</th>
                    <th className="p-2 text-center">{language === 'hi' ? 'जीएसटी' : 'GST'}</th>
                    <th className="p-2 text-center">{language === 'hi' ? 'इकाई' : 'Unit'}</th>
                    <th className="p-2 text-center">{language === 'hi' ? 'मात्रा' : 'Qty'}</th>
                    <th className="p-2 text-right">{language === 'hi' ? 'दर' : 'Rate (PTR)'}</th>
                    <th className="p-2 text-right">{language === 'hi' ? 'कर योग्य' : 'Taxable'}</th>
                    <th className="p-2 text-right">{language === 'hi' ? 'केन्द्रीय कर' : 'CGST'}</th>
                    <th className="p-2 text-right">{language === 'hi' ? 'राज्य कर' : 'SGST'}</th>
                    <th className="p-2 text-right">{language === 'hi' ? 'कुल राशि' : 'Amount'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                  {gstCalc.taxLines.map((line, idx) => (
                    <tr key={line.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="p-2 text-center text-slate-400 font-mono text-[10px]">{idx + 1}</td>
                      <td className="p-2 font-medium text-slate-900">
                        <div>{line.name}</div>
                        {line.hindiName && (
                          <div className="text-[10px] text-slate-400 font-normal">{line.hindiName}</div>
                        )}
                      </td>
                      <td className="p-2 text-center font-mono text-[10px] font-bold text-slate-600">
                        {line.hsnCode}
                      </td>
                      <td className="p-2 text-center font-mono text-[10px] text-blue-700 font-semibold">
                        {line.gstRatePercent}%
                      </td>
                      <td className="p-2 text-center uppercase text-slate-500 text-[10px] font-bold">
                        {line.unit}
                      </td>
                      <td className="p-2 text-center font-bold text-slate-900">{line.quantity}</td>
                      <td className="p-2 text-right font-mono text-slate-600">{formatRupees(line.ratePaise)}</td>
                      <td className="p-2 text-right font-mono text-slate-700">
                        {formatRupees(line.taxableAmountPaise)}
                      </td>
                      <td className="p-2 text-right font-mono text-slate-500 text-[10px]">
                        {formatRupees(line.cgstPaise)}
                      </td>
                      <td className="p-2 text-right font-mono text-slate-500 text-[10px]">
                        {formatRupees(line.sgstPaise)}
                      </td>
                      <td className="p-2 text-right font-mono font-bold text-slate-900">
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
                    <th className="p-2.5 w-10 text-center">#</th>
                    <th className="p-2.5">{language === 'hi' ? 'वस्तु का नाम' : 'Item Description'}</th>
                    <th className="p-2.5 text-center">{language === 'hi' ? 'इकाई' : 'Unit'}</th>
                    <th className="p-2.5 text-center">{language === 'hi' ? 'मात्रा' : 'Qty'}</th>
                    <th className="p-2.5 text-right">{language === 'hi' ? 'थोक दर' : 'Rate (PTR)'}</th>
                    <th className="p-2.5 text-right">{language === 'hi' ? 'कुल राशि' : 'Amount'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                  {bill.lines.map((line, idx) => (
                    <tr key={line.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="p-2.5 text-center text-slate-400 font-mono text-[10px]">{idx + 1}</td>
                      <td className="p-2.5 font-medium text-slate-900">
                        <div>{line.name}</div>
                        {line.hindiName && (
                          <div className="text-[10px] text-slate-400 font-normal">{line.hindiName}</div>
                        )}
                      </td>
                      <td className="p-2.5 text-center uppercase text-slate-500 text-[10px] font-bold">
                        {line.unit}
                      </td>
                      <td className="p-2.5 text-center font-bold text-slate-900">{line.quantity}</td>
                      <td className="p-2.5 text-right font-mono text-slate-600">{formatRupees(line.ratePaise)}</td>
                      <td className="p-2.5 text-right font-mono font-bold text-slate-900">
                        {formatRupees(line.totalPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* --- GSTR-1 HSN TAX BREAKDOWN: MOBILE CARD LIST (md:hidden, print:hidden) --- */}
        {gstMode === 'GST_INVOICE' && (
          <div className="md:hidden print:hidden space-y-1 pt-1">
            <div className="flex items-center justify-between text-[9px] font-bold text-[#17307A] uppercase tracking-wider px-0.5">
              <span>{language === 'hi' ? 'एचएसएन कर विवरण' : 'HSN Tax Breakdown'}</span>
              <span className="text-[8px] text-slate-400">CGST 50% + SGST 50%</span>
            </div>
            <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50/60 p-2">
              {gstCalc.hsnSummary.map((group) => (
                <div key={`${group.hsnCode}_${group.gstRatePercent}`} className="flex items-center justify-between text-[9px] py-0.5 border-b border-slate-200/50 last:border-none">
                  <div>
                    <span className="font-mono font-bold text-slate-800">HSN {group.hsnCode}</span>
                    <span className="text-blue-700 font-semibold ml-1">({group.gstRatePercent}%)</span>
                    <span className="text-slate-400 ml-1 text-[8px] truncate max-w-[130px] inline-block align-bottom">
                      {language === 'hi' ? group.descriptionHi : group.descriptionEn}
                    </span>
                  </div>
                  <div className="text-right font-mono">
                    <span className="text-slate-500">Taxable {formatRupees(group.taxableAmountPaise)}</span>
                    <span className="font-bold text-[#17307A] ml-1.5">Tax {formatRupees(group.totalTaxPaise)}</span>
                  </div>
                </div>
              ))}
              <div className="pt-1 flex justify-between items-center text-[9px] font-bold text-slate-900 border-t border-slate-300">
                <span>{language === 'hi' ? 'कर योग' : 'Total Tax:'}</span>
                <span className="font-mono text-[#17307A]">{formatRupees(gstCalc.grandTaxPaise)}</span>
              </div>
            </div>
          </div>
        )}

        {/* --- GSTR-1 HSN TAX BREAKDOWN: DESKTOP TABLE (hidden md:block, print:block) --- */}
        {gstMode === 'GST_INVOICE' && (
          <div className="hidden md:block print:block space-y-1 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-[#17307A] uppercase tracking-wider flex items-center gap-1">
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#17307A]" />
                <span>
                  {language === 'hi'
                    ? 'एचएसएन कर विवरण'
                    : 'HSN Tax Breakdown (GSTR-1 Compliant)'}
                </span>
              </span>
              <span className="text-[10px] text-slate-400">
                CGST 50% + SGST 50% Intra-State Split
              </span>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs bg-slate-50/40">
                <thead className="bg-slate-100 text-slate-700 uppercase text-[9px] font-bold tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="p-1.5 text-center w-16">{language === 'hi' ? 'एचएसएन' : 'HSN Code'}</th>
                    <th className="p-1.5">{language === 'hi' ? 'श्रेणी' : 'Category / Description'}</th>
                    <th className="p-1.5 text-right">{language === 'hi' ? 'कर योग्य मूल्य' : 'Taxable Value'}</th>
                    <th className="p-1.5 text-right">{language === 'hi' ? 'केन्द्रीय कर' : 'CGST Amount'}</th>
                    <th className="p-1.5 text-right">{language === 'hi' ? 'राज्य कर' : 'SGST Amount'}</th>
                    <th className="p-1.5 text-right">{language === 'hi' ? 'कुल कर' : 'Total Tax'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 font-medium text-slate-700">
                  {gstCalc.hsnSummary.map((group) => (
                    <tr key={`${group.hsnCode}_${group.gstRatePercent}`} className="hover:bg-slate-50">
                      <td className="p-1.5 text-center font-mono font-bold text-slate-800">
                        {group.hsnCode}
                      </td>
                      <td className="p-1.5 text-slate-600">
                        {language === 'hi' ? group.descriptionHi : group.descriptionEn} ({group.gstRatePercent}%)
                      </td>
                      <td className="p-1.5 text-right font-mono text-slate-800 font-semibold">
                        {formatRupees(group.taxableAmountPaise)}
                      </td>
                      <td className="p-1.5 text-right font-mono text-slate-600">
                        {formatRupees(group.cgstPaise)} ({group.cgstRatePercent}%)
                      </td>
                      <td className="p-1.5 text-right font-mono text-slate-600">
                        {formatRupees(group.sgstPaise)} ({group.sgstRatePercent}%)
                      </td>
                      <td className="p-1.5 text-right font-mono font-bold text-slate-900">
                        {formatRupees(group.totalTaxPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-100/80 border-t border-slate-200 font-bold text-slate-800 text-xs">
                  <tr>
                    <td colSpan={2} className="p-1.5 text-right text-slate-600">
                      {language === 'hi' ? 'कर योग' : 'Tax Summary Total:'}
                    </td>
                    <td className="p-1.5 text-right font-mono text-slate-900">
                      {formatRupees(gstCalc.taxableSubtotalPaise)}
                    </td>
                    <td className="p-1.5 text-right font-mono text-slate-700">
                      {formatRupees(gstCalc.totalCgstPaise)}
                    </td>
                    <td className="p-1.5 text-right font-mono text-slate-700">
                      {formatRupees(gstCalc.totalSgstPaise)}
                    </td>
                    <td className="p-1.5 text-right font-mono text-[#17307A]">
                      {formatRupees(gstCalc.grandTaxPaise)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Totals & Fixed-Amount UPI QR Section */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-6 items-start pt-2 sm:pt-4 border-t border-slate-200">
          {/* Left: Fixed-Amount UPI QR Code & Pay Button */}
          <div className="p-2.5 sm:p-3.5 rounded-lg sm:rounded-xl border border-slate-200 bg-slate-50/50 flex flex-col gap-2.5">
            <div className="flex flex-row items-center gap-2.5 sm:gap-4">
              <div className="bg-white p-1.5 rounded-lg border border-slate-200/90 shadow-2xs shrink-0">
                {qrDataUrl ? (
                  <img src={qrDataUrl} alt="UPI Payment QR Code" className="w-16 h-16 sm:w-24 sm:h-24 object-contain" />
                ) : (
                  <div className="w-16 h-16 sm:w-24 sm:h-24 bg-slate-100 rounded flex items-center justify-center text-slate-400 text-[9px]">
                    Loading QR...
                  </div>
                )}
              </div>

              <div className="space-y-0.5 text-left min-w-0 flex-1">
                <div className="font-bold text-[10px] sm:text-xs text-[#17307A] flex items-center gap-1">
                  <QrCode className="w-3 h-3 text-[#17307A]" />
                  <span>{language === 'hi' ? 'निश्चित राशि भुगतान कोड' : 'Fixed-Amount UPI QR'}</span>
                </div>
                <p className="text-[9px] sm:text-[10px] text-slate-500 leading-tight">
                  {language === 'hi'
                    ? 'किसी भी यूपीआई ऐप से स्कैन करके सटीक बिल राशि का भुगतान करें।'
                    : 'Scan with any UPI application (GPay, PhonePe, Paytm). Pre-filled amount.'}
                </p>
                <div className="pt-0.5">
                  <span className="text-[9px] sm:text-[10px] font-mono font-bold text-slate-800 block truncate">
                    VPA: {bill.tenant.upiId}
                  </span>
                  <span className="text-[8px] sm:text-[9px] text-slate-400 block font-mono truncate">
                    Ref: {bill.upiReference || bill.billNumber}
                  </span>
                  <div className="mt-0.5 font-mono font-bold text-xs sm:text-sm text-[#17307A]">
                    {formatRupees(activeTotalPaise)}
                  </div>
                </div>
              </div>
            </div>

            {/* 1-Click Pay Button (Retailer View only - Retailers pay the distributor, distributor does not pay themselves) */}
            {isRetailerView && (
              <div className="pt-1 print:hidden border-t border-slate-200/70">
                <a
                  href={`upi://pay?pa=${encodeURIComponent(bill.tenant.upiId)}&pn=${encodeURIComponent(
                    bill.tenant.name
                  )}&am=${(activeTotalPaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(
                    `Bill ${bill.billNumber}`
                  )}&tr=${encodeURIComponent(bill.upiReference || bill.billNumber)}`}
                  className="w-full flex items-center justify-center gap-2 py-2 sm:py-2.5 px-3 rounded-lg sm:rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white font-bold text-xs sm:text-sm shadow-sm transition-all active:scale-[0.98] cursor-pointer"
                >
                  <IndianRupee className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-200" />
                  <span>
                    {language === 'hi'
                      ? `${formatRupees(activeTotalPaise)} का भुगतान करें`
                      : `Pay ${formatRupees(activeTotalPaise)}`}
                  </span>
                </a>
                <p className="text-[8px] sm:text-[9px] text-slate-400 text-center mt-1">
                  {language === 'hi'
                    ? 'सीधे यूपीआई ऐप से भुगतान करने के लिए बटन दबाएं।'
                    : 'Tap button to pay directly via UPI app.'}
                </p>
              </div>
            )}
          </div>

          {/* Right: Totals Calculation Summary */}
          <div className="space-y-1 sm:space-y-1.5 bg-slate-50 p-2 sm:p-3.5 rounded-lg sm:rounded-xl border border-slate-200 text-[10px] sm:text-xs">
            {gstMode === 'GST_INVOICE' ? (
              /* GST Totals Breakdown */
              <>
                <div className="flex justify-between items-center text-slate-600">
                  <span>{language === 'hi' ? 'कर योग्य मूल्य' : 'Taxable Subtotal'}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatRupees(gstCalc.taxableSubtotalPaise)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-slate-600">
                  <span>{language === 'hi' ? 'केन्द्रीय कर' : 'Central Tax (CGST)'}</span>
                  <span className="font-mono font-semibold text-slate-800">
                    +{formatRupees(gstCalc.totalCgstPaise)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-slate-600">
                  <span>{language === 'hi' ? 'राज्य कर' : 'State Tax (SGST)'}</span>
                  <span className="font-mono font-semibold text-slate-800">
                    +{formatRupees(gstCalc.totalSgstPaise)}
                  </span>
                </div>

                <div className="flex justify-between items-center font-semibold text-blue-700 bg-blue-50/80 px-1.5 py-0.5 rounded text-[9px] sm:text-[11px]">
                  <span>{language === 'hi' ? 'कुल कर राशि' : 'Total GST Amount'}</span>
                  <span className="font-mono">
                    +{formatRupees(gstCalc.grandTaxPaise)}
                  </span>
                </div>

                <div className="pt-1 border-t border-slate-300 flex justify-between items-center font-bold text-slate-900">
                  <span className="text-[11px] sm:text-xs text-[#17307A]">
                    {language === 'hi' ? 'कुल देय राशि' : 'Total Invoice Amount'}
                  </span>
                  <span className="text-xs sm:text-sm font-mono font-bold text-[#17307A]">
                    {formatRupees(activeTotalPaise)}
                  </span>
                </div>
              </>
            ) : (
              /* Standard Wholesale Bill Totals */
              <>
                <div className="flex justify-between items-center text-slate-600">
                  <span>{language === 'hi' ? 'सामान का योग' : 'Item Subtotal'}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatRupees(standardSubtotalPaise)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-emerald-700">
                  <span>{language === 'hi' ? 'योजना बचत' : 'Scheme Savings'}</span>
                  <span className="font-mono font-bold">
                    -{formatRupees(Math.max(0, standardSubtotalPaise - bill.totalPaise))}
                  </span>
                </div>

                <div className="pt-1 border-t border-slate-300 flex justify-between items-center font-bold text-slate-900">
                  <span className="text-[11px] sm:text-xs text-[#17307A]">
                    {language === 'hi' ? 'कुल देय राशि' : 'Total Amount Due'}
                  </span>
                  <span className="text-xs sm:text-sm font-mono font-bold text-[#17307A]">
                    {formatRupees(activeTotalPaise)}
                  </span>
                </div>
              </>
            )}

            {bill.paidAmountPaise > 0 && (
              <div className="pt-1 border-t border-slate-200 space-y-0.5 text-[9px] sm:text-[11px]">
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

        {/* Footer Tenant Info */}
        <div className="pt-2 border-t border-slate-200 text-center text-[9px] sm:text-[10px] text-slate-400">
          <p className="font-medium text-slate-500">
            {bill.tenant.name} • Krishi Upaj Mandi, Ratlam (M.P.)
          </p>
        </div>
      </div>
    </div>
  );
}
