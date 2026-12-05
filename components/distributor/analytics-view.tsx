'use client';

import React, { useState, useMemo } from 'react';
import {
  BarChart3,
  TrendingUp,
  Download,
  MapPin,
  Calendar,
  Store,
  ShoppingBag,
  Award,
  ChevronDown,
  ChevronUp,
  Filter,
  CheckCircle2,
  AlertCircle,
  Package,
  IndianRupee,
  FileText,
  Truck,
  X,
  MessageCircle,
  XCircle,
  ArrowRight,
  ExternalLink,
} from 'lucide-react';
import { formatPaise } from '@/lib/money';
import { useTranslation } from '@/lib/i18n/context';

export interface AreaBreakdownItem {
  id: string;
  name: string;
  routeGroupName: string;
  orderDayOfWeek: number;
  cutoffTime: string;
  totalShops: number;
  activeShops: number;
  quietShops: number;
  coveragePercent: number;
  ordersCount: number;
  revenuePaise: number;
  aovPaise: number;
  topShops: { id: string; name: string; owner: string; spendPaise: number; orderCount: number }[];
  bottomShops: { id: string; name: string; owner: string; spendPaise: number; orderCount: number }[];
  allShops?: { id: string; name: string; owner: string; phone: string; spendPaise: number; orderCount: number; isCovered: boolean }[];
}

export interface WeekdayComparisonItem {
  day: number;
  name: string;
  nameHi: string;
  ordersCount: number;
  revenuePaise: number;
}

export interface BrandMixSubgroupItem {
  name: string;
  revenuePaise: number;
  percentage: number;
}

export interface BrandMixItem {
  id: string;
  name: string;
  revenuePaise: number;
  percentage: number;
  subgroups?: BrandMixSubgroupItem[];
}

export interface AnalyticsData {
  filters: { range: string; areaFilter: string };
  summary: {
    totalRevenuePaise: number;
    totalOrders: number;
    averageOrderValuePaise: number;
    totalShopsCount: number;
    activeShopsCount: number;
    quietShopsCount: number;
    overallCoveragePercent: number;
  };
  areaBreakdowns: AreaBreakdownItem[];
  weekdayComparison: WeekdayComparisonItem[];
  brandMix: BrandMixItem[];
}

interface Props {
  initialData: AnalyticsData;
}

export default function AnalyticsView({ initialData }: Props) {
  const { language } = useTranslation();
  const [data, setData] = useState<AnalyticsData>(initialData);
  const [range, setRange] = useState<string>('8W');
  const [selectedAreaId, setSelectedAreaId] = useState<string>('ALL');
  const [loading, setLoading] = useState(false);
  const [expandedAreaId, setExpandedAreaId] = useState<string | null>(null);
  const [activeModal, setActiveModal] = useState<
    'TOTAL_REVENUE' | 'TOTAL_ORDERS' | 'AVG_ORDER_VALUE' | 'ACTIVE_VS_QUIET' | 'ROUTE_COVERAGE' | null
  >(null);
  const [routeCoverageTab, setRouteCoverageTab] = useState<'ALL' | 'MISSED' | 'COVERED'>('ALL');
  const [quietShopsFilter, setQuietShopsFilter] = useState<'ALL' | 'ACTIVE' | 'QUIET'>('ALL');

  // Re-fetch analytics when range or area changes
  const fetchAnalytics = async (newRange: string, newAreaId: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/distributor/analytics?range=${newRange}&areaId=${newAreaId}`);
      if (res.ok) {
        const json = await res.json();
        setData(json);
      }
    } catch (err) {
      console.error('Failed to load analytics', err);
    } finally {
      setLoading(false);
    }
  };

  const handleRangeChange = (newRange: string) => {
    setRange(newRange);
    fetchAnalytics(newRange, selectedAreaId);
  };

  const handleAreaChange = (newAreaId: string) => {
    setSelectedAreaId(newAreaId);
    fetchAnalytics(range, newAreaId);
  };

  const maxWeekdayOrders = useMemo(() => {
    const counts = data.weekdayComparison.map((w) => w.ordersCount);
    return Math.max(...counts, 1);
  }, [data.weekdayComparison]);

  const maxAreaRevenue = useMemo(() => {
    const revs = data.areaBreakdowns.map((a) => a.revenuePaise);
    return Math.max(...revs, 1);
  }, [data.areaBreakdowns]);

  const handleExportCsv = () => {
    window.location.href = `/api/distributor/analytics/export?range=${range}&areaId=${selectedAreaId}`;
  };

  const handleExportRouteCoverageCsv = () => {
    const headers = [
      'Market Area',
      'Route Group',
      'Cutoff Time',
      'Shop Name',
      'Owner Name',
      'Phone',
      'Coverage Status',
      'Orders Count',
      'Total Spend (INR)',
    ];
    const rows: string[][] = [];

    data.areaBreakdowns.forEach((area) => {
      const shops = area.allShops || [];
      if (shops.length === 0) {
        rows.push([
          `"${area.name.replace(/"/g, '""')}"`,
          `"${area.routeGroupName.replace(/"/g, '""')}"`,
          `"${area.cutoffTime}"`,
          '"No shops registered"',
          '""',
          '""',
          `"${area.coveragePercent}% Route Coverage"`,
          `${area.ordersCount}`,
          `${(area.revenuePaise / 100).toFixed(2)}`,
        ]);
      } else {
        shops.forEach((shop) => {
          rows.push([
            `"${area.name.replace(/"/g, '""')}"`,
            `"${area.routeGroupName.replace(/"/g, '""')}"`,
            `"${area.cutoffTime}"`,
            `"${shop.name.replace(/"/g, '""')}"`,
            `"${shop.owner.replace(/"/g, '""')}"`,
            `"${shop.phone || ''}"`,
            shop.isCovered ? '"Covered (Ordered)"' : '"Missed (No Order)"',
            `${shop.orderCount}`,
            `${(shop.spendPaise / 100).toFixed(2)}`,
          ]);
        });
      }
    });

    const csvContent =
      '\uFEFF' +
      [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `route-coverage-report-${range}-${selectedAreaId}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-6">
      {/* 1. Header & Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <BarChart3 className="w-5 h-5 sm:w-6 sm:h-6 text-[#17307A] shrink-0" />
            <span>
              {language === 'hi' ? 'क्षेत्रीय बिक्री एवं ऑर्डर विश्लेषण' : 'Area Sales & Order Analytics'}
            </span>
          </h1>
          <p className="hidden sm:block text-[11px] sm:text-xs text-slate-500 mt-0.5">
            {language === 'hi'
              ? 'बाज़ार क्षेत्र अनुसार राजस्व, औसत ऑर्डर मूल्य, सक्रिय दुकानें एवं रूट कवरेज (रद्द ऑर्डर छोड़कर)'
              : 'Area-wise revenue, average order value, active shops, and route coverage (excluding cancelled orders)'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Date Range Pills */}
          <div className="bg-slate-100 p-1 rounded-xl flex items-center text-xs font-semibold">
            {[
              { key: '7D', labelEn: '7 Days', labelHi: '7 दिवस' },
              { key: '30D', labelEn: '30 Days', labelHi: '30 दिवस' },
              { key: '8W', labelEn: '8 Weeks', labelHi: '8 सप्ताह' },
              { key: 'ALL', labelEn: 'All Time', labelHi: 'सम्पूर्ण' },
            ].map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => handleRangeChange(p.key)}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  range === p.key
                    ? 'bg-white text-[#17307A] shadow-2xs font-bold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {language === 'hi' ? p.labelHi : p.labelEn}
              </button>
            ))}
          </div>

          {/* Area Selector */}
          <select
            value={selectedAreaId}
            onChange={(e) => handleAreaChange(e.target.value)}
            className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#17307A]"
          >
            <option value="ALL">
              {language === 'hi' ? 'सभी बाज़ार क्षेत्र' : 'All Market Areas'}
            </option>
            {initialData.areaBreakdowns.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          {/* Export CSV Button */}
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#17307A]" />
            <span>{language === 'hi' ? 'सीएसवी डाउनलोड' : 'Export CSV'}</span>
          </button>
        </div>
      </div>

      {/* 2. Pulse Summary KPI Cards (Interactive Drilldown Triggers) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3.5">
        {/* Total Revenue - Navy financial hero */}
        <button
          type="button"
          onClick={() => setActiveModal('TOTAL_REVENUE')}
          className="w-full text-left bg-gradient-to-br from-blue-50/70 via-white to-blue-50/30 border border-blue-200/80 rounded-2xl p-2.5 sm:p-4 space-y-1 shadow-2xs hover:border-[#17307A] hover:shadow-sm transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#17307A]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] sm:text-[11px] font-bold text-[#17307A] uppercase tracking-wider truncate">
              {language === 'hi' ? 'कुल बिक्री राजस्व' : 'Total Revenue'}
            </span>
            <IndianRupee className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#17307A] shrink-0" />
          </div>
          <div className="text-base sm:text-xl font-black text-[#17307A] tracking-tight">
            {formatPaise(data.summary.totalRevenuePaise)}
          </div>
          <div className="text-[9px] sm:text-[10px] text-emerald-700 font-bold flex items-center gap-1 truncate">
            <CheckCircle2 className="w-3 h-3 shrink-0 text-emerald-600" />
            <span>{language === 'hi' ? 'स्वीकृत व पूर्ण ऑर्डर' : 'Valid Confirmed'}</span>
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-blue-100/60 text-[9px] sm:text-[10px] text-[#17307A] font-semibold">
            <span>{language === 'hi' ? 'विवरण देखें' : 'View details'}</span>
            <ArrowRight className="w-2.5 h-2.5" />
          </div>
        </button>

        {/* Total Orders - Slate volume card */}
        <button
          type="button"
          onClick={() => setActiveModal('TOTAL_ORDERS')}
          className="w-full text-left bg-white border border-slate-200 rounded-2xl p-2.5 sm:p-4 space-y-1 shadow-2xs hover:border-slate-400 hover:shadow-sm transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-slate-400"
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 uppercase tracking-wider truncate">
              {language === 'hi' ? 'कुल ऑर्डर' : 'Total Orders'}
            </span>
            <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 shrink-0" />
          </div>
          <div className="text-base sm:text-xl font-black text-slate-900 tracking-tight">
            {data.summary.totalOrders}
          </div>
          <div className="text-[9px] sm:text-[10px] text-slate-500 truncate">
            {language === 'hi' ? 'रद्द ऑर्डर छोड़कर' : 'Excluding cancelled'}
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[9px] sm:text-[10px] text-slate-500 font-semibold">
            <span>{language === 'hi' ? 'विवरण देखें' : 'View details'}</span>
            <ArrowRight className="w-2.5 h-2.5" />
          </div>
        </button>

        {/* AOV - Warm Amber/Orange efficiency card */}
        <button
          type="button"
          onClick={() => setActiveModal('AVG_ORDER_VALUE')}
          className="w-full text-left bg-gradient-to-br from-orange-50/70 via-white to-orange-50/20 border border-orange-200/80 rounded-2xl p-2.5 sm:p-4 space-y-1 shadow-2xs hover:border-orange-400 hover:shadow-sm transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-orange-400"
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] sm:text-[11px] font-bold text-orange-800 uppercase tracking-wider truncate">
              {language === 'hi' ? 'औसत ऑर्डर मूल्य' : 'Avg Order Value'}
            </span>
            <TrendingUp className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-orange-600 shrink-0" />
          </div>
          <div className="text-base sm:text-xl font-black text-[#F58220] tracking-tight">
            {formatPaise(data.summary.averageOrderValuePaise)}
          </div>
          <div className="text-[9px] sm:text-[10px] text-slate-500 truncate">
            {language === 'hi' ? 'प्रति सक्रिय ऑर्डर' : 'Per active order'}
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-orange-100/60 text-[9px] sm:text-[10px] text-orange-700 font-semibold">
            <span>{language === 'hi' ? 'विवरण देखें' : 'View details'}</span>
            <ArrowRight className="w-2.5 h-2.5" />
          </div>
        </button>

        {/* Active vs Quiet Shops - Purple engagement card */}
        <button
          type="button"
          onClick={() => setActiveModal('ACTIVE_VS_QUIET')}
          className="w-full text-left bg-gradient-to-br from-purple-50/60 via-white to-purple-50/20 border border-purple-200/70 rounded-2xl p-2.5 sm:p-4 space-y-1 shadow-2xs hover:border-purple-400 hover:shadow-sm transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-purple-400"
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] sm:text-[11px] font-bold text-purple-800 uppercase tracking-wider truncate">
              {language === 'hi' ? 'सक्रिय बनाम शांत' : 'Active vs Quiet'}
            </span>
            <Store className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-purple-600 shrink-0" />
          </div>
          <div className="text-base sm:text-xl font-black text-slate-900 tracking-tight">
            {data.summary.activeShopsCount}{' '}
            <span className="text-xs text-slate-400 font-medium">/ {data.summary.totalShopsCount}</span>
          </div>
          <div className="text-[9px] sm:text-[10px] text-purple-700 truncate font-medium">
            {data.summary.quietShopsCount} {language === 'hi' ? 'शांत दुकानें' : 'quiet shops'}
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-purple-100/60 text-[9px] sm:text-[10px] text-purple-700 font-semibold">
            <span>{language === 'hi' ? 'विवरण देखें' : 'View details'}</span>
            <ArrowRight className="w-2.5 h-2.5" />
          </div>
        </button>

        {/* Route Coverage - Indigo progress banner */}
        <button
          type="button"
          onClick={() => setActiveModal('ROUTE_COVERAGE')}
          className="w-full text-left bg-white border border-slate-200 rounded-2xl p-2.5 sm:p-4 space-y-1 shadow-2xs col-span-2 lg:col-span-1 hover:border-indigo-400 hover:shadow-sm transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-400"
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 uppercase tracking-wider truncate">
              {language === 'hi' ? 'कुल रूट कवरेज' : 'Route Coverage'}
            </span>
            <Truck className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-indigo-600 shrink-0" />
          </div>
          <div className="text-base sm:text-xl font-black text-indigo-700 tracking-tight">
            {data.summary.overallCoveragePercent}%
          </div>
          <div className="w-full bg-slate-100 rounded-full h-1.5 mt-1 overflow-hidden">
            <div
              className="bg-[#17307A] h-full rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, data.summary.overallCoveragePercent)}%` }}
            />
          </div>
          <div className="text-[9px] sm:text-[10px] text-slate-500 font-medium leading-tight mt-1 truncate">
            {language === 'hi'
              ? 'ऑर्डर देने वाली दुकानें / रूट की सक्रिय दुकानें'
              : 'Ordered shops / Active shops on route'}
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[9px] sm:text-[10px] text-indigo-700 font-semibold">
            <span>{language === 'hi' ? 'कवरेज रिपोर्ट व विवरण' : 'Coverage report & details'}</span>
            <ArrowRight className="w-2.5 h-2.5" />
          </div>
        </button>
      </div>

      {/* 3. Weekday Comparison & Brand Mix Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Weekday Performance SVG Chart with Axes & Data Values */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {language === 'hi' ? 'सप्ताह के दिन अनुसार ऑर्डर एवं व्यापार' : 'Weekday Orders & Turnover Distribution'}
              </h2>
              <p className="hidden sm:block text-[11px] text-slate-400 mt-0.5">
                {language === 'hi' ? 'सोमवार से रविवार की दैनिक मांग का तुलनात्मक चार्ट' : 'Comparative demand rhythm across weekdays'}
              </p>
            </div>
            <Calendar className="w-4 h-4 text-slate-400" />
          </div>

          {/* SVG Bar Chart with Clear Axes & Explicit Data Values */}
          <div className="w-full overflow-x-auto">
            <svg
              className="w-full h-56 min-w-[340px]"
              viewBox="0 0 420 200"
              aria-label="Weekday Performance Chart"
            >
              {/* Horizontal Grid Lines */}
              <line x1="45" y1="20" x2="400" y2="20" stroke="#F1F5F9" strokeWidth="1" />
              <line x1="45" y1="60" x2="400" y2="60" stroke="#F1F5F9" strokeWidth="1" />
              <line x1="45" y1="100" x2="400" y2="100" stroke="#F1F5F9" strokeWidth="1" />
              <line x1="45" y1="140" x2="400" y2="140" stroke="#F1F5F9" strokeWidth="1" />

              {/* Y-Axis Line */}
              <line x1="45" y1="15" x2="45" y2="150" stroke="#CBD5E1" strokeWidth="1.5" />
              {/* X-Axis Line */}
              <line x1="45" y1="150" x2="400" y2="150" stroke="#CBD5E1" strokeWidth="1.5" />

              {/* Y-Axis Tick Labels */}
              <text x="40" y="24" textAnchor="end" fontSize="9" fill="#94A3B8" fontFamily="monospace">
                {maxWeekdayOrders}
              </text>
              <text x="40" y="85" textAnchor="end" fontSize="9" fill="#94A3B8" fontFamily="monospace">
                {Math.round(maxWeekdayOrders / 2)}
              </text>
              <text x="40" y="152" textAnchor="end" fontSize="9" fill="#94A3B8" fontFamily="monospace">
                0
              </text>

              {/* Bars and Values */}
              {data.weekdayComparison.map((w, idx) => {
                const barWidth = 32;
                const gap = 18;
                const x = 55 + idx * (barWidth + gap);
                const heightRatio = maxWeekdayOrders > 0 ? w.ordersCount / maxWeekdayOrders : 0;
                const barHeight = Math.max(4, heightRatio * 125);
                const y = 150 - barHeight;
                const isHighVolume = w.ordersCount > 0 && w.ordersCount === maxWeekdayOrders;

                return (
                  <g
                    key={w.day}
                    onClick={() => setActiveModal('TOTAL_ORDERS')}
                    className="cursor-pointer group"
                  >
                    {/* Bar Rectangle */}
                    <rect
                      x={x}
                      y={y}
                      width={barWidth}
                      height={barHeight}
                      rx="4"
                      fill={isHighVolume ? '#F58220' : '#17307A'}
                      className="transition-all group-hover:opacity-85"
                    />

                    {/* Exact Value text above bar */}
                    <text
                      x={x + barWidth / 2}
                      y={y - 4}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="bold"
                      fill={isHighVolume ? '#C2410C' : '#1E293B'}
                    >
                      {w.ordersCount}
                    </text>

                    {/* X-Axis Day Label */}
                    <text
                      x={x + barWidth / 2}
                      y="166"
                      textAnchor="middle"
                      fontSize="9"
                      fontWeight="bold"
                      fill="#475569"
                    >
                      {language === 'hi' ? w.nameHi.slice(0, 3) : w.name.slice(0, 3)}
                    </text>

                    {/* Monetary Value at footer */}
                    <text
                      x={x + barWidth / 2}
                      y="182"
                      textAnchor="middle"
                      fontSize="8"
                      fill="#94A3B8"
                    >
                      {w.revenuePaise > 0 ? `₹${Math.round(w.revenuePaise / 100000)}k` : '₹0'}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* Brand Mix Distribution */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {language === 'hi' ? 'ब्रांड हिस्सा एवं उत्पाद मिश्रण' : 'Brand Turnover & Sales Mix'}
              </h2>
              <p className="hidden sm:block text-[11px] text-slate-400 mt-0.5">
                {language === 'hi' ? 'कुल बिक्री में प्रत्येक ब्रांड का योगदान' : 'Percentage contribution of brands to net turnover'}
              </p>
            </div>
            <Package className="w-4 h-4 text-slate-400" />
          </div>

          <div className="space-y-3.5 pt-1">
            {data.brandMix.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                {language === 'hi' ? 'कोई ब्रांड डेटा उपलब्ध नहीं है।' : 'No brand data available.'}
              </div>
            ) : (
              data.brandMix.map((brand, idx) => (
                <div key={brand.id} className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-600 font-bold text-[10px] flex items-center justify-center">
                        {idx + 1}
                      </span>
                      <span className="font-bold text-slate-800">{brand.name}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-slate-600 font-medium">
                        {formatPaise(brand.revenuePaise)}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#17307A] font-bold text-[10px]">
                        {brand.percentage}%
                      </span>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                    <div
                      className="bg-gradient-to-r from-[#17307A] to-[#F58220] h-full rounded-full transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(3, brand.percentage))}%` }}
                    />
                  </div>

                  {/* Subgroup Breakdown inside each Brand */}
                  {brand.subgroups && brand.subgroups.length > 0 && (
                    <div className="pl-7 pt-1 space-y-1">
                      {brand.subgroups.map((sg) => (
                        <div key={sg.name} className="flex items-center justify-between text-[11px] text-slate-600">
                          <span className="truncate font-medium">• {sg.name}</span>
                          <span className="font-mono shrink-0">
                            {formatPaise(sg.revenuePaise)} ({sg.percentage}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* 4. Area Performance Breakdown Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs space-y-0">
        <div className="p-4 sm:px-5 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900 tracking-tight">
              {language === 'hi' ? 'बाज़ार क्षेत्र अनुसार प्रदर्शन सूची' : 'Market Area Performance Ledger'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {language === 'hi'
                ? 'प्रत्येक क्षेत्र के कुल ऑर्डर, राजस्व, रूट कवरेज और शीर्ष दुकानें'
                : 'Breakdown of orders, revenue, route coverage, and top performing stores per area'}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200">
              <tr>
                <th className="py-3 px-4">{language === 'hi' ? 'बाज़ार क्षेत्र' : 'Market Area'}</th>
                <th className="py-3 px-3">{language === 'hi' ? 'रूट समूह' : 'Route Group'}</th>
                <th className="py-3 px-3 text-right">{language === 'hi' ? 'ऑर्डर संख्या' : 'Orders'}</th>
                <th className="py-3 px-3 text-right">{language === 'hi' ? 'कुल राजस्व' : 'Revenue'}</th>
                <th className="py-3 px-3 text-right">{language === 'hi' ? 'औसत ऑर्डर मूल्य' : 'AOV'}</th>
                <th className="py-3 px-3 text-center">{language === 'hi' ? 'सक्रिय / शांत' : 'Active / Quiet'}</th>
                <th className="py-3 px-4 text-center">{language === 'hi' ? 'कवरेज %' : 'Coverage %'}</th>
                <th className="py-3 px-3 text-center">{language === 'hi' ? 'दुकानें' : 'Stores'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.areaBreakdowns.map((area) => {
                const isExpanded = expandedAreaId === area.id;

                return (
                  <React.Fragment key={area.id}>
                    <tr className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-[#17307A]" />
                          <span>{area.name}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {area.totalShops} {language === 'hi' ? 'पंजीकृत दुकानें' : 'registered shops'}
                        </div>
                      </td>

                      <td className="py-3.5 px-3">
                        <span className="font-semibold text-slate-700 block">{area.routeGroupName}</span>
                        <span className="text-[10px] text-slate-400 block font-mono">
                          {language === 'hi' ? 'कट-ऑफ' : 'Cut-off'} {area.cutoffTime}
                        </span>
                      </td>

                      <td className="py-3.5 px-3 text-right font-bold text-slate-900">
                        {area.ordersCount}
                      </td>

                      <td className="py-3.5 px-3 text-right font-black text-[#17307A]">
                        {formatPaise(area.revenuePaise)}
                      </td>

                      <td className="py-3.5 px-3 text-right font-mono text-slate-700">
                        {formatPaise(area.aovPaise)}
                      </td>

                      <td className="py-3.5 px-3 text-center">
                        <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                          {area.activeShops}
                        </span>{' '}
                        <span className="text-slate-300">/</span>{' '}
                        <span className="font-bold text-slate-400">
                          {area.quietShops}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <span className="font-bold text-slate-800 text-[11px]">
                            {area.coveragePercent}%
                          </span>
                          <div className="w-16 bg-slate-100 rounded-full h-1.5 overflow-hidden">
                            <div
                              className="bg-[#17307A] h-full rounded-full"
                              style={{ width: `${Math.min(100, area.coveragePercent)}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => setExpandedAreaId(isExpanded ? null : area.id)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 text-[11px] font-semibold transition-colors inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>{language === 'hi' ? 'शीर्ष दुकानें' : 'Rankings'}</span>
                          {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        </button>
                      </td>
                    </tr>

                    {/* Expandable Top & Bottom Stores Card */}
                    {isExpanded && (
                      <tr className="bg-slate-50/50">
                        <td colSpan={8} className="p-4 border-t border-slate-100">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {/* Top Shops */}
                            <div className="bg-white border border-emerald-200 rounded-xl p-3.5 space-y-2 shadow-2xs">
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-emerald-800 text-xs flex items-center gap-1.5">
                                  <Award className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>{language === 'hi' ? 'क्षेत्र की शीर्ष दुकानें' : 'Top Performing Stores'}</span>
                                </span>
                              </div>
                              <div className="space-y-1.5">
                                {area.topShops.length === 0 ? (
                                  <div className="text-[11px] text-slate-400 py-2">
                                    {language === 'hi' ? 'कोई सक्रिय ऑर्डर नहीं' : 'No active orders yet'}
                                  </div>
                                ) : (
                                  area.topShops.map((s, sIdx) => (
                                    <div
                                      key={s.id}
                                      className="flex items-center justify-between text-[11px] p-2 bg-slate-50/80 rounded-lg"
                                    >
                                      <div>
                                        <span className="font-bold text-slate-900">
                                          #{sIdx + 1} {s.name}
                                        </span>
                                        <span className="text-slate-400 block text-[10px]">{s.owner}</span>
                                      </div>
                                      <div className="text-right">
                                        <span className="font-bold text-[#17307A] block">
                                          {formatPaise(s.spendPaise)}
                                        </span>
                                        <span className="text-[10px] text-slate-400 block">
                                          {s.orderCount} {language === 'hi' ? 'ऑर्डर' : 'orders'}
                                        </span>
                                      </div>
                                    </div>
                                  ))
                                )}
                              </div>
                            </div>

                            {/* Bottom / Quiet Shops */}
                            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2 shadow-2xs">
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-slate-700 text-xs flex items-center gap-1.5">
                                  <AlertCircle className="w-3.5 h-3.5 text-slate-400" />
                                  <span>{language === 'hi' ? 'कम ऑर्डरल वाले स्टोर' : 'Lowest Volume Stores'}</span>
                                </span>
                              </div>
                              <div className="space-y-1.5">
                                {area.bottomShops.length === 0 ? (
                                  <div className="text-[11px] text-slate-400 py-2">
                                    {language === 'hi' ? 'सभी दुकानें सक्रिय हैं' : 'All stores are active'}
                                  </div>
                                ) : (
                                  area.bottomShops.map((s) => (
                                    <div
                                      key={s.id}
                                      className="flex items-center justify-between text-[11px] p-2 bg-slate-50/80 rounded-lg"
                                    >
                                      <div>
                                        <span className="font-semibold text-slate-800">{s.name}</span>
                                        <span className="text-slate-400 block text-[10px]">{s.owner}</span>
                                      </div>
                                      <div className="text-right">
                                        <span className="font-mono text-slate-600 block">
                                          {formatPaise(s.spendPaise)}
                                        </span>
                                        <span className="text-[10px] text-slate-400 block">
                                          {s.orderCount} {language === 'hi' ? 'ऑर्डर' : 'orders'}
                                        </span>
                                      </div>
                                    </div>
                                  ))
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. Interactive Drilldown Slide-Over Drawer Modal */}
      {activeModal && (
        <div className="fixed inset-0 z-50 overflow-hidden bg-slate-900/60 backdrop-blur-xs flex justify-end">
          <div
            className="fixed inset-0"
            onClick={() => setActiveModal(null)}
            aria-hidden="true"
          />

          <div className="relative w-full max-w-2xl bg-white shadow-2xl h-full flex flex-col z-10 animate-in slide-in-from-right duration-200">
            {/* Drawer Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/60">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight flex items-center gap-2">
                  {activeModal === 'TOTAL_REVENUE' && (
                    <>
                      <IndianRupee className="w-5 h-5 text-[#17307A]" />
                      <span>{language === 'hi' ? 'कुल बिक्री राजस्व विवरण' : 'Total Revenue Breakdown'}</span>
                    </>
                  )}
                  {activeModal === 'TOTAL_ORDERS' && (
                    <>
                      <FileText className="w-5 h-5 text-slate-700" />
                      <span>{language === 'hi' ? 'कुल ऑर्डर विवरण' : 'Total Orders Breakdown'}</span>
                    </>
                  )}
                  {activeModal === 'AVG_ORDER_VALUE' && (
                    <>
                      <TrendingUp className="w-5 h-5 text-orange-600" />
                      <span>{language === 'hi' ? 'औसत ऑर्डर मूल्य विवरण' : 'Average Order Value Breakdown'}</span>
                    </>
                  )}
                  {activeModal === 'ACTIVE_VS_QUIET' && (
                    <>
                      <Store className="w-5 h-5 text-purple-700" />
                      <span>{language === 'hi' ? 'सक्रिय एवं शांत दुकानें' : 'Active vs Quiet Retailers'}</span>
                    </>
                  )}
                  {activeModal === 'ROUTE_COVERAGE' && (
                    <>
                      <Truck className="w-5 h-5 text-indigo-700" />
                      <span>{language === 'hi' ? 'रूट कवरेज एवं छूटी हुई दुकानें' : 'Route Coverage & Missed Retailers'}</span>
                    </>
                  )}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {range === '7D'
                    ? language === 'hi' ? '7 दिवस' : '7 Days'
                    : range === '30D'
                    ? language === 'hi' ? '30 दिवस' : '30 Days'
                    : range === '8W'
                    ? language === 'hi' ? '8 सप्ताह' : '8 Weeks'
                    : language === 'hi' ? 'सम्पूर्ण' : 'All Time'}{' '}
                  •{' '}
                  {selectedAreaId === 'ALL'
                    ? language === 'hi' ? 'सभी बाज़ार क्षेत्र' : 'All Market Areas'
                    : data.areaBreakdowns.find((a) => a.id === selectedAreaId)?.name || ''}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                aria-label="Close details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Body with dynamic content */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
              {/* --- ROUTE COVERAGE MODAL --- */}
              {activeModal === 'ROUTE_COVERAGE' && (
                <div className="space-y-5">
                  {/* Summary Metric Cards */}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="bg-indigo-50/70 border border-indigo-200/80 rounded-xl p-3 text-center">
                      <span className="text-[10px] sm:text-[11px] font-bold text-indigo-900 uppercase block">
                        {language === 'hi' ? 'कुल रूट कवरेज' : 'Route Coverage'}
                      </span>
                      <span className="text-xl font-black text-indigo-700 mt-0.5 block">
                        {data.summary.overallCoveragePercent}%
                      </span>
                    </div>

                    <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-xl p-3 text-center">
                      <span className="text-[10px] sm:text-[11px] font-bold text-emerald-900 uppercase block">
                        {language === 'hi' ? 'कवर की गई दुकानें' : 'Covered Shops'}
                      </span>
                      <span className="text-xl font-black text-emerald-700 mt-0.5 block">
                        {data.summary.activeShopsCount}
                      </span>
                    </div>

                    <div className="bg-rose-50/70 border border-rose-200/80 rounded-xl p-3 text-center">
                      <span className="text-[10px] sm:text-[11px] font-bold text-rose-900 uppercase block">
                        {language === 'hi' ? 'छूटी हुई दुकानें' : 'Missed Shops'}
                      </span>
                      <span className="text-xl font-black text-rose-700 mt-0.5 block">
                        {data.summary.quietShopsCount}
                      </span>
                    </div>
                  </div>

                  {/* Primary Action: Export Route Coverage Report CSV */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="text-center sm:text-left">
                      <h4 className="text-xs font-bold text-slate-800">
                        {language === 'hi' ? 'रूट कवरेज रिपोर्ट एवं डेटा' : 'Route Coverage Audit Report'}
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {language === 'hi'
                          ? 'सभी क्षेत्रों व दुकानों की कवरेज स्थिति का पूरा विवरण'
                          : 'Complete list of ordered and missed retailers per route group'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleExportRouteCoverageCsv}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#17307A] hover:bg-[#12245E] text-white text-xs font-bold shadow-2xs transition-colors shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{language === 'hi' ? 'रूट कवरेज रिपोर्ट डाउनलोड' : 'Export Route Coverage Report (CSV)'}</span>
                    </button>
                  </div>

                  {/* Filter Pills */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRouteCoverageTab('ALL')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        routeCoverageTab === 'ALL'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {language === 'hi' ? 'सभी दुकानें' : 'All Shops'} ({data.summary.totalShopsCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setRouteCoverageTab('MISSED')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        routeCoverageTab === 'MISSED'
                          ? 'bg-rose-600 text-white'
                          : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                      }`}
                    >
                      {language === 'hi' ? 'छूटी हुई दुकानें' : 'Missed Shops'} ({data.summary.quietShopsCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setRouteCoverageTab('COVERED')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        routeCoverageTab === 'COVERED'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      }`}
                    >
                      {language === 'hi' ? 'कवर की गई दुकानें' : 'Covered Shops'} ({data.summary.activeShopsCount})
                    </button>
                  </div>

                  {/* Grouped Area by Area Coverage List */}
                  <div className="space-y-4">
                    {data.areaBreakdowns.map((area) => {
                      const allShopsInArea = area.allShops || [];
                      const filteredShops = allShopsInArea.filter((shop) => {
                        if (routeCoverageTab === 'MISSED') return !shop.isCovered;
                        if (routeCoverageTab === 'COVERED') return shop.isCovered;
                        return true;
                      });

                      if (filteredShops.length === 0 && routeCoverageTab !== 'ALL') {
                        return null;
                      }

                      return (
                        <div
                          key={area.id}
                          className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs"
                        >
                          <div className="bg-slate-50/80 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
                            <div>
                              <span className="font-bold text-xs text-slate-900 block">{area.name}</span>
                              <span className="text-[10px] text-slate-500 block">
                                {area.routeGroupName} • {language === 'hi' ? 'कट-ऑफ' : 'Cut-off'} {area.cutoffTime}
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="font-black text-xs text-indigo-700 block">
                                {area.coveragePercent}%
                              </span>
                              <span className="text-[10px] text-slate-400 block">
                                {area.activeShops} / {area.totalShops} {language === 'hi' ? 'दुकानें' : 'shops'}
                              </span>
                            </div>
                          </div>

                          <div className="divide-y divide-slate-100">
                            {filteredShops.length === 0 ? (
                              <div className="p-3 text-center text-xs text-slate-400">
                                {language === 'hi' ? 'इस श्रेणी में कोई दुकान नहीं' : 'No shops in this view'}
                              </div>
                            ) : (
                              filteredShops.map((shop) => (
                                <div
                                  key={shop.id}
                                  className="p-3 flex items-center justify-between gap-2 hover:bg-slate-50/60 transition-colors"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      {shop.isCovered ? (
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                      ) : (
                                        <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                                      )}
                                      <span className="font-bold text-xs text-slate-900 truncate">
                                        {shop.name}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-500 mt-0.5 truncate pl-5">
                                      {shop.owner} • {shop.phone || ''}
                                    </div>
                                  </div>

                                  <div className="text-right shrink-0 flex items-center gap-2">
                                    {shop.isCovered ? (
                                      <div>
                                        <span className="font-bold text-xs text-[#17307A] block">
                                          {formatPaise(shop.spendPaise)}
                                        </span>
                                        <span className="text-[10px] text-emerald-700 font-semibold block">
                                          {shop.orderCount} {language === 'hi' ? 'ऑर्डर' : 'orders'}
                                        </span>
                                      </div>
                                    ) : (
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[10px] font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-100">
                                          {language === 'hi' ? 'कोई ऑर्डर नहीं' : 'No Order'}
                                        </span>
                                        {shop.phone && (
                                          <a
                                            href={`https://wa.me/91${shop.phone.replace(/\D/g, '')}?text=${encodeURIComponent(
                                              language === 'hi'
                                                ? `नमस्ते ${shop.owner} जी, ${area.routeGroupName} रूट की डिलीवरी के लिए आपका ऑर्डर प्रतीक्षित है। कृपया अपना ऑर्डर बुक करवाएं।`
                                                : `Hello ${shop.owner}, order dispatch for ${area.routeGroupName} route is scheduled soon. Please place your order.`
                                            )}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded-lg hover:bg-emerald-100 transition-colors"
                                          >
                                            <MessageCircle className="w-3 h-3 text-emerald-600" />
                                            <span className="hidden sm:inline">
                                              {language === 'hi' ? 'व्हाट्सएप संदेश भेजें' : 'WhatsApp'}
                                            </span>
                                          </a>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* --- TOTAL REVENUE MODAL --- */}
              {activeModal === 'TOTAL_REVENUE' && (
                <div className="space-y-5">
                  <div className="bg-blue-50/70 border border-blue-200/80 rounded-xl p-4 text-center">
                    <span className="text-xs font-bold text-blue-900 uppercase block">
                      {language === 'hi' ? 'कुल बिक्री राजस्व' : 'Total Revenue'}
                    </span>
                    <span className="text-2xl font-black text-[#17307A] mt-1 block">
                      {formatPaise(data.summary.totalRevenuePaise)}
                    </span>
                    <span className="text-xs text-slate-500 mt-0.5 block">
                      {data.summary.totalOrders} {language === 'hi' ? 'कुल स्वीकृत ऑर्डर' : 'total confirmed orders'}
                    </span>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2">
                      {language === 'hi' ? 'बाज़ार क्षेत्र अनुसार राजस्व' : 'Revenue by Market Area'}
                    </h4>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                      {data.areaBreakdowns.map((area) => {
                        const pct =
                          data.summary.totalRevenuePaise > 0
                            ? Math.round((area.revenuePaise / data.summary.totalRevenuePaise) * 100)
                            : 0;
                        return (
                          <div key={area.id} className="p-3 flex items-center justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <span className="font-bold text-xs text-slate-900 block truncate">{area.name}</span>
                              <span className="text-[10px] text-slate-500 block truncate">
                                {area.ordersCount} {language === 'hi' ? 'ऑर्डर' : 'orders'} • {area.routeGroupName}
                              </span>
                              <div className="w-full bg-slate-100 rounded-full h-1 mt-1 overflow-hidden">
                                <div className="bg-[#17307A] h-full rounded-full" style={{ width: `${pct}%` }} />
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="font-black text-xs text-[#17307A] block">
                                {formatPaise(area.revenuePaise)}
                              </span>
                              <span className="text-[10px] font-bold text-slate-500 block">{pct}%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2">
                      {language === 'hi' ? 'ब्रांड बिक्री हिस्सेदारी' : 'Brand Turnover Distribution'}
                    </h4>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                      {data.brandMix.map((brand) => (
                        <div key={brand.id} className="p-3 flex items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <span className="font-bold text-xs text-slate-900 block truncate">{brand.name}</span>
                            <div className="w-full bg-slate-100 rounded-full h-1 mt-1 overflow-hidden">
                              <div
                                className="bg-[#F58220] h-full rounded-full"
                                style={{ width: `${brand.percentage}%` }}
                              />
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-black text-xs text-[#17307A] block">
                              {formatPaise(brand.revenuePaise)}
                            </span>
                            <span className="text-[10px] font-bold text-slate-500 block">
                              {brand.percentage}%
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* --- TOTAL ORDERS MODAL --- */}
              {activeModal === 'TOTAL_ORDERS' && (
                <div className="space-y-5">
                  <div className="bg-slate-100 border border-slate-200 rounded-xl p-4 text-center">
                    <span className="text-xs font-bold text-slate-600 uppercase block">
                      {language === 'hi' ? 'कुल ऑर्डर' : 'Total Orders'}
                    </span>
                    <span className="text-2xl font-black text-slate-900 mt-1 block">
                      {data.summary.totalOrders}
                    </span>
                    <span className="text-xs text-slate-500 mt-0.5 block">
                      {language === 'hi' ? 'रद्द ऑर्डर छोड़कर' : 'Excluding cancelled orders'}
                    </span>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2">
                      {language === 'hi' ? 'दिन अनुसार ऑर्डर विवरण' : 'Weekday Orders Breakdown'}
                    </h4>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                      {data.weekdayComparison.map((w) => (
                        <div key={w.day} className="p-3 flex items-center justify-between">
                          <div>
                            <span className="font-bold text-xs text-slate-900 block">
                              {language === 'hi' ? w.nameHi : w.name}
                            </span>
                            <span className="text-[10px] text-slate-400 block">
                              {formatPaise(w.revenuePaise)}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="font-black text-xs text-slate-900 block">
                              {w.ordersCount} {language === 'hi' ? 'ऑर्डर' : 'orders'}
                            </span>
                            <span className="text-[10px] text-slate-400 block">
                              {data.summary.totalOrders > 0
                                ? Math.round((w.ordersCount / data.summary.totalOrders) * 100)
                                : 0}
                              %
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2">
                      {language === 'hi' ? 'क्षेत्र अनुसार ऑर्डर' : 'Orders by Market Area'}
                    </h4>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                      {data.areaBreakdowns.map((area) => (
                        <div key={area.id} className="p-3 flex items-center justify-between">
                          <div>
                            <span className="font-bold text-xs text-slate-900 block">{area.name}</span>
                            <span className="text-[10px] text-slate-400 block">{area.routeGroupName}</span>
                          </div>
                          <div className="text-right">
                            <span className="font-black text-xs text-[#17307A] block">
                              {area.ordersCount} {language === 'hi' ? 'ऑर्डर' : 'orders'}
                            </span>
                            <span className="text-[10px] text-slate-400 block">
                              {language === 'hi' ? 'औसत' : 'AOV'}: {formatPaise(area.aovPaise)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* --- AVG ORDER VALUE MODAL --- */}
              {activeModal === 'AVG_ORDER_VALUE' && (
                <div className="space-y-5">
                  <div className="bg-orange-50/70 border border-orange-200/80 rounded-xl p-4 text-center">
                    <span className="text-xs font-bold text-orange-900 uppercase block">
                      {language === 'hi' ? 'समग्र औसत ऑर्डर मूल्य' : 'Average Order Value'}
                    </span>
                    <span className="text-2xl font-black text-[#F58220] mt-1 block">
                      {formatPaise(data.summary.averageOrderValuePaise)}
                    </span>
                    <span className="text-xs text-slate-500 mt-0.5 block">
                      {language === 'hi' ? 'प्रति सक्रिय ऑर्डर' : 'Per confirmed active order'}
                    </span>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2">
                      {language === 'hi' ? 'क्षेत्र अनुसार औसत ऑर्डर मूल्य' : 'AOV by Market Area'}
                    </h4>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                      {data.areaBreakdowns.map((area) => {
                        const diffPaise = area.aovPaise - data.summary.averageOrderValuePaise;
                        const isAboveAvg = diffPaise >= 0;
                        return (
                          <div key={area.id} className="p-3 flex items-center justify-between">
                            <div>
                              <span className="font-bold text-xs text-slate-900 block">{area.name}</span>
                              <span className="text-[10px] text-slate-500 block">
                                {area.ordersCount} {language === 'hi' ? 'ऑर्डर' : 'orders'} • {formatPaise(area.revenuePaise)}
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="font-black text-xs text-[#F58220] block">
                                {formatPaise(area.aovPaise)}
                              </span>
                              <span
                                className={`text-[10px] font-bold block ${
                                  isAboveAvg ? 'text-emerald-700' : 'text-slate-500'
                                }`}
                              >
                                {isAboveAvg ? '+' : ''}
                                {formatPaise(diffPaise)}{' '}
                                {language === 'hi' ? 'औसत से' : 'vs avg'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* --- ACTIVE VS QUIET SHOPS MODAL --- */}
              {activeModal === 'ACTIVE_VS_QUIET' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-purple-50/70 border border-purple-200/80 rounded-xl p-3 text-center">
                      <span className="text-[10px] sm:text-[11px] font-bold text-purple-900 uppercase block">
                        {language === 'hi' ? 'सक्रिय दुकानें' : 'Active Retailers'}
                      </span>
                      <span className="text-xl font-black text-purple-700 mt-0.5 block">
                        {data.summary.activeShopsCount}
                      </span>
                    </div>

                    <div className="bg-slate-100 border border-slate-200 rounded-xl p-3 text-center">
                      <span className="text-[10px] sm:text-[11px] font-bold text-slate-600 uppercase block">
                        {language === 'hi' ? 'शांत दुकानें' : 'Quiet Retailers'}
                      </span>
                      <span className="text-xl font-black text-slate-800 mt-0.5 block">
                        {data.summary.quietShopsCount}
                      </span>
                    </div>
                  </div>

                  {/* Filter Pills */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setQuietShopsFilter('ALL')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        quietShopsFilter === 'ALL'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {language === 'hi' ? 'सभी दुकानें' : 'All Shops'} ({data.summary.totalShopsCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuietShopsFilter('QUIET')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        quietShopsFilter === 'QUIET'
                          ? 'bg-purple-700 text-white'
                          : 'bg-purple-50 text-purple-700 hover:bg-purple-100'
                      }`}
                    >
                      {language === 'hi' ? 'शांत दुकानें' : 'Quiet Retailers'} ({data.summary.quietShopsCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuietShopsFilter('ACTIVE')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        quietShopsFilter === 'ACTIVE'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      }`}
                    >
                      {language === 'hi' ? 'सक्रिय दुकानें' : 'Active Retailers'} ({data.summary.activeShopsCount})
                    </button>
                  </div>

                  {/* Shops list */}
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                    {data.areaBreakdowns
                      .flatMap((a) =>
                        (a.allShops || []).map((s) => ({
                          ...s,
                          areaName: a.name,
                          routeGroupName: a.routeGroupName,
                        }))
                      )
                      .filter((shop) => {
                        if (quietShopsFilter === 'QUIET') return !shop.isCovered;
                        if (quietShopsFilter === 'ACTIVE') return shop.isCovered;
                        return true;
                      })
                      .map((shop) => (
                        <div key={shop.id} className="p-3 flex items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {shop.isCovered ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              ) : (
                                <AlertCircle className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                              )}
                              <span className="font-bold text-xs text-slate-900 truncate">{shop.name}</span>
                            </div>
                            <span className="text-[11px] text-slate-500 block truncate pl-5">
                              {shop.owner} • {shop.areaName}
                            </span>
                          </div>

                          <div className="text-right shrink-0">
                            {shop.isCovered ? (
                              <div>
                                <span className="font-bold text-xs text-[#17307A] block">
                                  {formatPaise(shop.spendPaise)}
                                </span>
                                <span className="text-[10px] text-slate-400 block">
                                  {shop.orderCount} {language === 'hi' ? 'ऑर्डर' : 'orders'}
                                </span>
                              </div>
                            ) : (
                              shop.phone && (
                                <a
                                  href={`https://wa.me/91${shop.phone.replace(/\D/g, '')}?text=${encodeURIComponent(
                                    language === 'hi'
                                      ? `नमस्ते ${shop.owner} जी, आपके क्षेत्र की डिलीवरी गाड़ी के लिए नया ऑर्डर दर्ज करवाएं।`
                                      : `Hello ${shop.owner}, please place your stock replenishment order.`
                                  )}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-1 rounded-lg hover:bg-purple-100 transition-colors"
                                >
                                  <MessageCircle className="w-3 h-3 text-purple-600" />
                                  <span>{language === 'hi' ? 'व्हाट्सएप संदेश भेजें' : 'WhatsApp'}</span>
                                </a>
                              )
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>

            {/* Drawer Footer */}
            <div className="p-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                {language === 'hi' ? 'बंद करें' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
