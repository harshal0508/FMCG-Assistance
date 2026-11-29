'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ShoppingBag,
  Package,
  IndianRupee,
  Clock,
  MapPin,
  Truck,
  Send,
  CheckCircle2,
  AlertCircle,
  XCircle,
  ArrowRight,
  TrendingUp,
  BarChart3,
  Calendar,
  X,
  ExternalLink,
  ChevronRight,
  Phone,
  MessageCircle,
  FileText,
  Store,
  Users,
  Receipt,
  Boxes,
} from 'lucide-react';
import { formatPaise } from '@/lib/money';
import { useTranslation } from '@/lib/i18n/context';

export interface MetricOrderItem {
  id: string;
  order_number: string;
  shop_name: string;
  owner_name?: string;
  phone?: string;
  area_name: string;
  total_paise: number;
  status: string;
  created_at: string;
}

export interface PendingShopCollectionItem {
  shop_id: string;
  shop_name: string;
  owner_name: string;
  phone: string;
  area_name: string;
  unpaid_bills_count: number;
  outstanding_paise: number;
}

export interface QuietShopItem {
  id: string;
  name: string;
  owner_name: string;
  phone: string;
  area_name: string;
  days_since: number;
  usual_interval: number;
  is_quiet: boolean;
}

export interface AreaRevenueDetailItem {
  id: string;
  name: string;
  owner_name: string;
  phone: string;
  order_count: number;
  total_revenue_paise: number;
  outstanding_paise: number;
}

export interface AreaRevenueItem {
  id: string;
  name: string;
  total_paise: number;
  shop_count: number;
  active_shop_count?: number;
  retailers?: AreaRevenueDetailItem[];
}

export interface WeeklyTrendItem {
  week_index?: number;
  week_label: string;
  date_range?: string;
  count: number;
  turnover_paise: number;
  average_order_paise?: number;
  unique_shops_count?: number;
  orders?: MetricOrderItem[];
}

export interface DashboardProps {
  metrics: {
    ordersTodayCount: number;
    ordersTodayTurnoverPaise: number;
    ordersTodayList?: MetricOrderItem[];
    toPackCount: number;
    toPackOrders?: MetricOrderItem[];
    toCollectPaise: number;
    pendingCollectionList?: PendingShopCollectionItem[];
    quietShopsCount: number;
    quietShopsList?: QuietShopItem[];
  };
  todaysRoute: {
    routeName: string;
    cutoffTime: string;
    areas: string[];
    packingReadinessPercent: number;
    readyToDeliverOrders: number;
    totalRouteOrders: number;
  };
  recentOrders: Array<{
    id: string;
    order_number: string;
    shop_name: string;
    area_name: string;
    total_paise: number;
    status: string;
    source: string;
    created_at: string;
  }>;
  quietShops: Array<QuietShopItem>;
  areaRevenue: Array<AreaRevenueItem>;
  weeklyTrend: Array<WeeklyTrendItem>;
}

type ActiveModal =
  | { type: 'ORDERS_TODAY' }
  | { type: 'TO_PACK' }
  | { type: 'PENDING_COLLECTION' }
  | { type: 'QUIET_SHOPS' }
  | { type: 'WEEK_DETAIL'; week: WeeklyTrendItem }
  | { type: 'AREA_DETAIL'; area: AreaRevenueItem }
  | null;

export default function DashboardView({
  metrics,
  todaysRoute,
  recentOrders,
  quietShops,
  areaRevenue,
  weeklyTrend,
}: DashboardProps) {
  const { language, t } = useTranslation();
  const [nudgedShops, setNudgedShops] = useState<Record<string, boolean>>({});
  const [showCancelledOrders, setShowCancelledOrders] = useState(false);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);

  const activeRecentOrders = recentOrders.filter((o) => o.status !== 'CANCELLED');
  const cancelledRecentOrders = recentOrders.filter((o) => o.status === 'CANCELLED');
  const displayedOrders = showCancelledOrders
    ? [...activeRecentOrders, ...cancelledRecentOrders]
    : activeRecentOrders;

  const handleNudge = (shopId: string) => {
    setNudgedShops((prev) => ({ ...prev, [shopId]: true }));
  };

  const maxAreaPaise = Math.max(...areaRevenue.map((a) => a.total_paise), 1);
  const maxWeeklyCount = Math.max(...weeklyTrend.map((w) => w.count), 1);

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'DELIVERED':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{t('delivered')}</span>
          </span>
        );
      case 'CONFIRMED':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{t('confirmed')}</span>
          </span>
        );
      case 'PACKING':
      case 'PACKED':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
            <Clock className="w-3.5 h-3.5" />
            <span>{t('packing')}</span>
          </span>
        );
      case 'CANCELLED':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">
            <XCircle className="w-3.5 h-3.5" />
            <span>{t('cancelled')}</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
            <span>{status}</span>
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
        <div>
          <h1 className="text-lg sm:text-xl md:text-2xl font-bold text-[#17307A] tracking-tight">
            {t('todayOverview')}
          </h1>
          <p className="text-[11px] sm:text-xs md:text-sm text-slate-500 mt-0.5">
            {t('todaySubtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Link
            href="/d/orders/new"
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-[#F58220] hover:bg-[#F58220]/90 text-white text-xs font-bold shadow-sm transition-colors"
          >
            <span>+ {language === 'hi' ? 'नया फोन ऑर्डर' : 'New Order'}</span>
          </Link>
        </div>
      </div>

      {/* 4 Top Focus Cards (Clickable Drilldown) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5 md:gap-4">
        {/* Card 1: Orders Today */}
        <div
          role="button"
          tabIndex={0}
          data-testid="metric-orders-today"
          onClick={() => setActiveModal({ type: 'ORDERS_TODAY' })}
          className="bg-white border border-[#E2E8F0] hover:border-[#17307A] hover:shadow-md rounded-xl p-3 sm:p-4 shadow-xs transition-all cursor-pointer group active:scale-[0.99] flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate group-hover:text-[#17307A] transition-colors">
                {t('ordersToday')}
              </span>
              <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg bg-blue-50 group-hover:bg-[#17307A] text-[#17307A] group-hover:text-white flex items-center justify-center shrink-0 transition-colors">
                <ShoppingBag className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
            </div>
            <div className="text-lg sm:text-2xl md:text-3xl font-extrabold text-[#17307A] mt-1 sm:mt-2">
              {metrics.ordersTodayCount}
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-400 mt-0.5 sm:mt-1 truncate">
              {metrics.ordersTodayTurnoverPaise > 0
                ? `${formatPaise(metrics.ordersTodayTurnoverPaise)} ${language === 'hi' ? 'बिक्री' : 'turnover'}`
                : language === 'hi' ? 'कट-ऑफ से पहले का सत्र' : 'Pre-cutoff intake'}
            </div>
          </div>
          <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400 group-hover:text-[#17307A] transition-colors font-medium">
            <span>{language === 'hi' ? 'विवरण देखें' : 'View details'}</span>
            <ChevronRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
          </div>
        </div>

        {/* Card 2: To Pack */}
        <div
          role="button"
          tabIndex={0}
          data-testid="metric-to-pack"
          onClick={() => setActiveModal({ type: 'TO_PACK' })}
          className="bg-white border border-[#E2E8F0] hover:border-amber-500 hover:shadow-md rounded-xl p-3 sm:p-4 shadow-xs transition-all cursor-pointer group active:scale-[0.99] flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate group-hover:text-amber-700 transition-colors">
                {t('toPack')}
              </span>
              <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg bg-amber-50 group-hover:bg-amber-600 text-amber-600 group-hover:text-white flex items-center justify-center shrink-0 transition-colors">
                <Package className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
            </div>
            <div className="text-lg sm:text-2xl md:text-3xl font-extrabold text-amber-600 mt-1 sm:mt-2">
              {metrics.toPackCount}
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-400 mt-0.5 sm:mt-1 truncate">
              {language === 'hi' ? 'डिलीवरी के लिए तैयार करें' : 'Pending warehouse packing'}
            </div>
          </div>
          <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400 group-hover:text-amber-700 transition-colors font-medium">
            <span>{language === 'hi' ? 'सामग्री सूची व ऑर्डर' : 'Pack list & orders'}</span>
            <ChevronRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
          </div>
        </div>

        {/* Card 3: Payments to Collect */}
        <div
          role="button"
          tabIndex={0}
          data-testid="metric-pending-collection"
          onClick={() => setActiveModal({ type: 'PENDING_COLLECTION' })}
          className="bg-white border border-[#E2E8F0] hover:border-emerald-600 hover:shadow-md rounded-xl p-3 sm:p-4 shadow-xs transition-all cursor-pointer group active:scale-[0.99] flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate group-hover:text-emerald-700 transition-colors">
                {t('toCollect')}
              </span>
              <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg bg-emerald-50 group-hover:bg-emerald-600 text-emerald-600 group-hover:text-white flex items-center justify-center shrink-0 transition-colors">
                <IndianRupee className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
            </div>
            <div className="text-lg sm:text-2xl md:text-3xl font-extrabold text-slate-900 mt-1 sm:mt-2">
              {formatPaise(metrics.toCollectPaise)}
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-400 mt-0.5 sm:mt-1 truncate">
              {language === 'hi' ? 'बकाया उधारी और बिल' : 'Outstanding shop balances'}
            </div>
          </div>
          <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400 group-hover:text-emerald-700 transition-colors font-medium">
            <span>{language === 'hi' ? 'दुकानदार बहीखाता' : 'Shop balances'}</span>
            <ChevronRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
          </div>
        </div>

        {/* Card 4: Quiet Shops */}
        <div
          role="button"
          tabIndex={0}
          data-testid="metric-quiet-shops"
          onClick={() => setActiveModal({ type: 'QUIET_SHOPS' })}
          className="bg-white border border-[#E2E8F0] hover:border-rose-500 hover:shadow-md rounded-xl p-3 sm:p-4 shadow-xs transition-all cursor-pointer group active:scale-[0.99] flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-500 truncate group-hover:text-rose-700 transition-colors">
                {t('quietShops')}
              </span>
              <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg bg-rose-50 group-hover:bg-rose-600 text-rose-600 group-hover:text-white flex items-center justify-center shrink-0 transition-colors">
                <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
            </div>
            <div className="text-lg sm:text-2xl md:text-3xl font-extrabold text-rose-600 mt-1 sm:mt-2">
              {metrics.quietShopsCount}
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-400 mt-0.5 sm:mt-1 truncate">
              {language === 'hi' ? '१४ दिन से कोई ऑर्डर नहीं' : 'Overdue for re-order'}
            </div>
          </div>
          <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400 group-hover:text-rose-700 transition-colors font-medium">
            <span>{language === 'hi' ? 'सभी शांत दुकानें' : 'All quiet shops'}</span>
            <ChevronRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
          </div>
        </div>
      </div>

      {/* Today's Delivery Route Card */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#17307A] text-white flex items-center justify-center shrink-0 shadow-2xs">
              <Truck className="w-5 h-5 text-[#F58220]" />
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase text-slate-400 tracking-wider">
                {t('todaysRoute')}
              </div>
              <div className="text-sm sm:text-base font-bold text-[#17307A]">
                {todaysRoute.routeName}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              <span>{t('routeCutoff')}: {todaysRoute.cutoffTime}</span>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4">
          <div>
            <div className="text-xs text-slate-500 font-medium mb-1.5">{t('scheduledArea')}</div>
            <div className="flex flex-wrap gap-1.5">
              {todaysRoute.areas.map((area, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-xs font-medium"
                >
                  <MapPin className="w-3 h-3 text-[#17307A]" />
                  <span>{area}</span>
                </span>
              ))}
            </div>
          </div>

          <div className="md:col-span-2 flex flex-col justify-center">
            <div className="flex justify-between items-center text-xs mb-1.5">
              <span className="font-semibold text-slate-700">{t('packProgress')}</span>
              <span className="font-bold text-[#17307A]">{todaysRoute.packingReadinessPercent}%</span>
            </div>
            <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
              <div
                className="bg-[#17307A] h-2.5 rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(5, todaysRoute.packingReadinessPercent))}%` }}
              />
            </div>
            <div className="text-[11px] text-slate-400 mt-1.5 flex justify-between">
              <span>{todaysRoute.readyToDeliverOrders} {language === 'hi' ? 'ऑर्डर पैक हो चुके हैं' : 'orders packed & ready'}</span>
              <span>{todaysRoute.totalRouteOrders} {language === 'hi' ? 'कुल निर्धारित ऑर्डर' : 'total scheduled'}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Two Column Layout: Recent Orders & Quiet Shops */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Recent Orders (2 cols) */}
        <div className="lg:col-span-2 bg-white border border-[#E2E8F0] rounded-xl shadow-xs overflow-hidden">
          <div className="p-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-[#17307A]">{t('recentOrders')}</h2>
              <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#17307A] text-[11px] font-bold">
                {activeRecentOrders.length} Active
              </span>
            </div>

            <div className="flex items-center gap-3">
              {cancelledRecentOrders.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowCancelledOrders(!showCancelledOrders)}
                  className={`text-[11px] font-semibold px-2 py-1 rounded-lg border transition-colors ${
                    showCancelledOrders
                      ? 'bg-slate-200 border-slate-300 text-slate-800'
                      : 'bg-slate-50 border-slate-200 text-slate-500 hover:text-slate-700'
                  }`}
                >
                  {showCancelledOrders ? 'Hide Cancelled' : `Show Cancelled (${cancelledRecentOrders.length})`}
                </button>
              )}

              <Link
                href="/d/orders"
                className="text-xs font-semibold text-[#17307A] hover:underline flex items-center gap-1"
              >
                <span>{t('viewAllOrders')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200">
                <tr>
                  <th className="p-3.5 pl-4">Order #</th>
                  <th className="p-3.5">Retailer</th>
                  <th className="p-3.5">Market Area</th>
                  <th className="p-3.5 text-right">Total (₹)</th>
                  <th className="p-3.5 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedOrders.map((ord) => {
                  const isCancelled = ord.status === 'CANCELLED';
                  return (
                    <tr
                      key={ord.id}
                      className={`transition-colors ${
                        isCancelled
                          ? 'opacity-50 bg-slate-50/50 hover:bg-slate-100/50 text-slate-400'
                          : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <td className={`p-3.5 pl-4 font-bold ${isCancelled ? 'text-slate-400 line-through' : 'text-slate-800'}`}>
                        <Link href={`/d/bills/${ord.id}`} className="hover:text-[#17307A] hover:underline">
                          {ord.order_number}
                        </Link>
                      </td>
                      <td className="p-3.5">
                        <div className={`font-semibold ${isCancelled ? 'text-slate-500 line-through' : 'text-slate-900'}`}>
                          {ord.shop_name}
                        </div>
                        <div className="text-[11px] text-slate-400">{ord.created_at}</div>
                      </td>
                      <td className="p-3.5 text-slate-500">
                        {ord.area_name}
                      </td>
                      <td className={`p-3.5 text-right font-bold ${isCancelled ? 'text-slate-400 line-through' : 'text-slate-900'}`}>
                        {formatPaise(ord.total_paise)}
                      </td>
                      <td className="p-3.5 text-center">
                        {isCancelled ? (
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-400 text-[10px] font-bold border border-slate-200">
                            CANCELLED
                          </span>
                        ) : (
                          getStatusBadge(ord.status)
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Quiet Shops Alert with 1-click Nudge (1 col) */}
        <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-xs overflow-hidden flex flex-col">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[#17307A]">{t('quietShopsTitle')}</h2>
              <p className="text-xs text-slate-500 mt-0.5">{t('quietShopsSubtitle')}</p>
            </div>
            <button
              onClick={() => setActiveModal({ type: 'QUIET_SHOPS' })}
              className="text-xs font-semibold text-[#17307A] hover:underline shrink-0"
            >
              {language === 'hi' ? 'सभी देखें' : 'View All'} ({metrics.quietShopsCount})
            </button>
          </div>

          <div className="divide-y divide-slate-100 flex-1 overflow-y-auto max-h-[360px]">
            {quietShops.map((shop) => {
              const isNudged = nudgedShops[shop.id];
              return (
                <div key={shop.id} className="p-3.5 flex items-center justify-between hover:bg-slate-50 transition-colors">
                  <div className="min-w-0 pr-2">
                    <div className="font-bold text-slate-900 text-xs truncate">{shop.name}</div>
                    <div className="text-[11px] text-slate-500">{shop.owner_name} • {shop.area_name}</div>
                    <div className="text-[10px] text-rose-600 font-medium mt-0.5">
                      {shop.days_since} {language === 'hi' ? 'दिन पहले अंतिम ऑर्डर' : 'days since last order'}
                    </div>
                  </div>

                  <button
                    onClick={() => handleNudge(shop.id)}
                    disabled={isNudged}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                      isNudged
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-[#17307A] text-white hover:bg-[#17307A]/90'
                    }`}
                  >
                    {isNudged ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{t('nudgeSent')}</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>{t('sendNudge')}</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Revenue by Area & Weekly Orders Trend (2 Equal Columns) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Revenue by Area (Clickable Drilldown) */}
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 shadow-xs">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-[#17307A] flex items-center gap-1.5">
                <span>{t('revenueByArea')}</span>
                <span className="text-[10px] font-normal px-2 py-0.5 rounded-full bg-blue-50 text-[#17307A] border border-blue-200">
                  {language === 'hi' ? 'क्लिक करके देखें' : 'Click to inspect'}
                </span>
              </h2>
              <div className="text-[11px] text-slate-400 mt-0.5">{t('revenueExcludesCancelled')}</div>
            </div>
            <BarChart3 className="w-4 h-4 text-slate-400" />
          </div>

          <div className="space-y-3 pt-3">
            {areaRevenue.map((area, idx) => {
              const pct = Math.round((area.total_paise / maxAreaPaise) * 100);
              return (
                <div
                  key={area.id}
                  data-testid={`area-row-${idx}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => setActiveModal({ type: 'AREA_DETAIL', area })}
                  className="p-2 sm:p-2.5 -mx-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition-all cursor-pointer group active:scale-[0.99]"
                >
                  <div className="flex justify-between items-center text-xs mb-1">
                    <span className="font-semibold text-slate-800 group-hover:text-[#17307A] flex items-center gap-1 transition-colors">
                      <span>{area.name}</span>
                      <ChevronRight className="w-3 h-3 text-slate-400 group-hover:text-[#17307A] group-hover:translate-x-0.5 transition-all" />
                    </span>
                    <span className="font-bold text-[#17307A]">{formatPaise(area.total_paise)}</span>
                  </div>
                  <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                    <div
                      className="bg-[#17307A] h-2 rounded-full transition-all duration-500 group-hover:bg-[#F58220]"
                      style={{ width: `${Math.min(100, Math.max(3, pct))}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1 flex justify-between items-center">
                    <span>{area.shop_count} {language === 'hi' ? 'दुकानें' : 'retailers'}</span>
                    <span className="text-[#17307A] opacity-0 group-hover:opacity-100 transition-opacity font-semibold">
                      {language === 'hi' ? 'दुकानदार विवरण खोलें →' : 'View retailers →'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Weekly Orders Trend (Clickable Drilldown) */}
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 shadow-xs">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-[#17307A] flex items-center gap-1.5">
                <span>{t('weeklyOrderTrend')}</span>
                <span className="text-[10px] font-normal px-2 py-0.5 rounded-full bg-blue-50 text-[#17307A] border border-blue-200">
                  {language === 'hi' ? 'सप्ताह चुनें' : 'Click any week'}
                </span>
              </h2>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {language === 'hi' ? '८ सप्ताह का निरंतर रुझान (क्लिक करके विवरण देखें)' : '8-week completed delivery volume (Click any bar for details)'}
              </div>
            </div>
            <TrendingUp className="w-4 h-4 text-slate-400" />
          </div>

          <div className="h-48 pt-6 flex items-end justify-between gap-2">
            {weeklyTrend.map((wk, idx) => {
              const heightPct = Math.round((wk.count / maxWeeklyCount) * 100);
              return (
                <button
                  key={idx}
                  type="button"
                  data-testid={`week-bar-${idx}`}
                  onClick={() => setActiveModal({ type: 'WEEK_DETAIL', week: wk })}
                  className="flex-1 flex flex-col items-center gap-1 group cursor-pointer focus:outline-hidden"
                  title={`${wk.week_label}: ${wk.count} orders (${formatPaise(wk.turnover_paise)}) - Click for details`}
                >
                  <span className="text-[10px] font-bold text-slate-700 group-hover:text-[#F58220] transition-colors">
                    {wk.count}
                  </span>
                  <div className="w-full bg-slate-100 h-28 rounded-md flex items-end p-0.5 group-hover:ring-2 group-hover:ring-[#F58220]/40 transition-all">
                    <div
                      className="w-full bg-[#17307A] rounded-xs transition-all duration-300 group-hover:bg-[#F58220]"
                      style={{ height: `${Math.min(100, Math.max(8, heightPct))}%` }}
                    />
                  </div>
                  <span className="text-[9px] text-slate-400 group-hover:text-slate-900 group-hover:font-semibold truncate max-w-full text-center transition-colors">
                    {wk.week_label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* Interactive Detail Drawer Modal                                          */}
      {/* ========================================================================= */}
      {activeModal && (
        <div className="fixed inset-0 z-50 flex justify-end">
          {/* Backdrop */}
          <div
            data-testid="drawer-backdrop"
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs transition-opacity animate-in fade-in duration-200"
            onClick={() => setActiveModal(null)}
          />

          {/* Drawer Panel */}
          <div data-testid="drilldown-drawer" className="relative w-full max-w-lg md:max-w-xl bg-white h-full shadow-2xl flex flex-col z-10 animate-in slide-in-from-right duration-200 font-sans">
            {/* ----------------------------------------------------------------- */}
            {/* 1. Modal: ORDERS TODAY                                           */}
            {/* ----------------------------------------------------------------- */}
            {activeModal.type === 'ORDERS_TODAY' && (
              <>
                <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#17307A] flex items-center justify-center shrink-0">
                      <ShoppingBag className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-[#17307A]">
                        {language === 'hi' ? 'आज के ऑर्डर' : "Today's Orders"}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {metrics.ordersTodayCount} {language === 'hi' ? 'ऑर्डर' : 'orders'} • {formatPaise(metrics.ordersTodayTurnoverPaise)} {language === 'hi' ? 'कुल मूल्य' : 'turnover'}
                      </p>
                    </div>
                  </div>
                  <button
                    data-testid="close-drawer-btn"
                    onClick={() => setActiveModal(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
                  {(!metrics.ordersTodayList || metrics.ordersTodayList.length === 0) ? (
                    <div className="py-12 text-center space-y-3">
                      <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 mx-auto flex items-center justify-center">
                        <ShoppingBag className="w-6 h-6" />
                      </div>
                      <div className="text-sm font-semibold text-slate-700">
                        {language === 'hi' ? 'आज कोई नया ऑर्डर नहीं मिला है' : 'No pre-cutoff orders received yet today'}
                      </div>
                      <p className="text-xs text-slate-400 max-w-xs mx-auto">
                        {language === 'hi' ? 'नया फोन ऑर्डर लेने के लिए नीचे बटन पर क्लिक करें।' : 'Click below to record a new phone order or browse previous orders.'}
                      </p>
                      <Link
                        href="/d/orders/new"
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F58220] text-white font-bold text-xs shadow-sm hover:bg-[#F58220]/90 transition-colors"
                      >
                        <span>+ {language === 'hi' ? 'नया फोन ऑर्डर लें' : 'Create Phone Order'}</span>
                      </Link>
                    </div>
                  ) : (
                    metrics.ordersTodayList.map((ord) => (
                      <div key={ord.id} className="p-3.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-white shadow-2xs space-y-2">
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="font-bold text-slate-900 text-sm">{ord.shop_name}</div>
                            <div className="text-xs text-slate-500">{ord.area_name} • <span className="font-mono text-slate-700">{ord.order_number}</span></div>
                          </div>
                          <div className="text-right">
                            <div className="font-bold text-[#17307A] text-sm">{formatPaise(ord.total_paise)}</div>
                            <div className="text-[10px] text-slate-400">{ord.created_at}</div>
                          </div>
                        </div>
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                          {getStatusBadge(ord.status)}
                          <Link
                            href={`/d/bills/${ord.id}`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#17307A] hover:underline"
                          >
                            <Receipt className="w-3.5 h-3.5 text-[#F58220]" />
                            <span>{language === 'hi' ? 'थोक बिल देखें' : 'View Bill & QR'}</span>
                          </Link>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
                  <Link
                    href="/d/orders"
                    className="text-xs font-semibold text-slate-600 hover:text-[#17307A]"
                  >
                    {language === 'hi' ? 'सभी ऑर्डर खोलें →' : 'View full orders list →'}
                  </Link>
                  <button
                    onClick={() => setActiveModal(null)}
                    className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold transition-colors"
                  >
                    {language === 'hi' ? 'बंद करें' : 'Close'}
                  </button>
                </div>
              </>
            )}

            {/* ----------------------------------------------------------------- */}
            {/* 2. Modal: TO PACK                                                */}
            {/* ----------------------------------------------------------------- */}
            {activeModal.type === 'TO_PACK' && (
              <>
                <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                      <Package className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900">
                        {language === 'hi' ? 'पैक करने योग्य ऑर्डर' : 'Orders Waiting to Pack'}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {metrics.toPackCount} {language === 'hi' ? 'ऑर्डर वेयरहाउस में तैयार करने हैं' : 'orders pending warehouse packing'}
                      </p>
                    </div>
                  </div>
                  <button
                    data-testid="close-drawer-btn"
                    onClick={() => setActiveModal(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
                  {/* Big Action: Open Pick List */}
                  <Link
                    href="/d/picklist"
                    className="block p-3.5 rounded-xl bg-gradient-to-r from-[#17307A] to-[#1E3A8A] text-white shadow-sm hover:shadow-md transition-all group"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <Boxes className="w-5 h-5 text-[#F58220]" />
                        <div>
                          <div className="font-bold text-sm">
                            {language === 'hi' ? 'वेयरहाउस सामग्री सूची खोलें' : 'Open Warehouse Pick List'}
                          </div>
                          <div className="text-[11px] text-white/80">
                            {language === 'hi' ? 'रूट एवं ब्रांड अनुसार सामान की पैकिंग करें' : 'Consolidated items for route packing'}
                          </div>
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-[#F58220] group-hover:translate-x-1 transition-transform" />
                    </div>
                  </Link>

                  <div className="text-[11px] font-bold uppercase text-slate-400 tracking-wider pt-1">
                    {language === 'hi' ? 'निर्धारित ऑर्डर सूची' : 'Pending Orders'} ({metrics.toPackCount})
                  </div>

                  {(!metrics.toPackOrders || metrics.toPackOrders.length === 0) ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      {language === 'hi' ? 'कोई लंबित ऑर्डर नहीं है।' : 'No orders pending packing.'}
                    </div>
                  ) : (
                    metrics.toPackOrders.map((ord) => (
                      <div key={ord.id} className="p-3.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-white shadow-2xs space-y-2">
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="font-bold text-slate-900 text-sm">{ord.shop_name}</div>
                            <div className="text-xs text-slate-500">{ord.area_name} • <span className="font-mono">{ord.order_number}</span></div>
                          </div>
                          <div className="text-right">
                            <div className="font-bold text-[#17307A] text-sm">{formatPaise(ord.total_paise)}</div>
                            <div className="text-[10px] text-slate-400">{ord.created_at}</div>
                          </div>
                        </div>
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                          {getStatusBadge(ord.status)}
                          <Link
                            href={`/d/bills/${ord.id}`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#17307A] hover:underline"
                          >
                            <Receipt className="w-3.5 h-3.5 text-[#F58220]" />
                            <span>{language === 'hi' ? 'बिल एवं चालान देखें' : 'View Bill & Challan'}</span>
                          </Link>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
                  <Link
                    href="/d/picklist"
                    className="text-xs font-semibold text-[#17307A] hover:underline"
                  >
                    {language === 'hi' ? 'सामग्री सूची पर जाएं →' : 'Go to Pick List →'}
                  </Link>
                  <button
                    onClick={() => setActiveModal(null)}
                    className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold transition-colors"
                  >
                    {language === 'hi' ? 'बंद करें' : 'Close'}
                  </button>
                </div>
              </>
            )}

            {/* ----------------------------------------------------------------- */}
            {/* 3. Modal: PENDING COLLECTION                                     */}
            {/* ----------------------------------------------------------------- */}
            {activeModal.type === 'PENDING_COLLECTION' && (
              <>
                <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                      <IndianRupee className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900">
                        {language === 'hi' ? 'बकाया उधारी एवं वसूली' : 'Pending Shop Collections'}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {formatPaise(metrics.toCollectPaise)} {language === 'hi' ? 'कुल बकाया' : 'total outstanding balance'}
                      </p>
                    </div>
                  </div>
                  <button
                    data-testid="close-drawer-btn"
                    onClick={() => setActiveModal(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
                  <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl flex items-center justify-between text-xs text-emerald-900">
                    <div>
                      <div className="font-bold">{language === 'hi' ? 'दुकानदार बहीखाता विवरण' : 'Outstanding Retailer Balances'}</div>
                      <div className="text-[11px] text-emerald-700">
                        {(metrics.pendingCollectionList || []).length} {language === 'hi' ? 'दुकानों पर उधारी शेष है' : 'shops with overdue balances'}
                      </div>
                    </div>
                    <Link
                      href="/d/payments"
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold text-[11px] shadow-2xs hover:bg-emerald-700 transition-colors"
                    >
                      {language === 'hi' ? 'भुगतान दर्ज करें' : 'Record Payment'}
                    </Link>
                  </div>

                  {(!metrics.pendingCollectionList || metrics.pendingCollectionList.length === 0) ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      {language === 'hi' ? 'कोई बकाया उधारी नहीं है। सभी खाते चुकता हैं।' : 'No outstanding balances. All accounts cleared!'}
                    </div>
                  ) : (
                    metrics.pendingCollectionList.map((shop) => (
                      <div key={shop.shop_id} className="p-3.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-white shadow-2xs space-y-2.5">
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="font-bold text-slate-900 text-sm">{shop.shop_name}</div>
                            <div className="text-xs text-slate-500">{shop.owner_name} • {shop.area_name}</div>
                            <div className="text-[11px] text-slate-400 pt-0.5">
                              {shop.unpaid_bills_count} {language === 'hi' ? 'बिल बकाया' : 'unpaid bills'}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] uppercase font-bold text-slate-400">{language === 'hi' ? 'बकाया राशि' : 'Due Amount'}</div>
                            <div className="font-bold text-rose-600 text-base">{formatPaise(shop.outstanding_paise)}</div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 gap-2">
                          <Link
                            href={`/d/shops/${shop.shop_id}/ledger`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#17307A] hover:underline"
                          >
                            <FileText className="w-3.5 h-3.5 text-[#17307A]" />
                            <span>{language === 'hi' ? 'बहीखाता देखें' : 'View Ledger'}</span>
                          </Link>

                          <a
                            href={`https://wa.me/91${shop.phone}?text=${encodeURIComponent(
                              `नमस्ते ${shop.owner_name} जी, आपका कुल बकाया ₹${(shop.outstanding_paise / 100).toFixed(0)} है। कृपया भुगतान कर रसीद प्राप्त करें। धन्यवाद - Demo Traders Ratlam`
                            )}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 text-xs font-semibold transition-colors"
                          >
                            <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                            <span>{language === 'hi' ? 'तगादा भेजें' : 'WhatsApp Reminder'}</span>
                          </a>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
                  <Link
                    href="/d/payments"
                    className="text-xs font-semibold text-[#17307A] hover:underline"
                  >
                    {language === 'hi' ? 'पूर्ण भुगतान पृष्ठ खोलें →' : 'Open full Payments page →'}
                  </Link>
                  <button
                    onClick={() => setActiveModal(null)}
                    className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold transition-colors"
                  >
                    {language === 'hi' ? 'बंद करें' : 'Close'}
                  </button>
                </div>
              </>
            )}

            {/* ----------------------------------------------------------------- */}
            {/* 4. Modal: QUIET SHOPS                                            */}
            {/* ----------------------------------------------------------------- */}
            {activeModal.type === 'QUIET_SHOPS' && (
              <>
                <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                      <Clock className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900">
                        {language === 'hi' ? 'शांत दुकानें (पुनः ऑर्डर में देरी)' : 'Quiet Shops (Overdue for Re-order)'}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {metrics.quietShopsCount} {language === 'hi' ? 'दुकानों ने नियमित समय से ऑर्डर नहीं दिया' : 'retailers exceeded their normal order frequency'}
                      </p>
                    </div>
                  </div>
                  <button
                    data-testid="close-drawer-btn"
                    onClick={() => setActiveModal(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                    {language === 'hi'
                      ? 'ये दुकानें अपने सामान्य ऑर्डर अंतराल से पीछे चल रही हैं। 1-क्लिक से रिमाइंडर भेजकर व्यापार पुनः सक्रिय करें।'
                      : 'These retailers have not ordered within their usual purchasing schedule. Send a 1-click WhatsApp nudge to reactivate them.'}
                  </div>

                  {(metrics.quietShopsList || quietShops).map((shop) => {
                    const isNudged = nudgedShops[shop.id];
                    return (
                      <div key={shop.id} className="p-3.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-white shadow-2xs space-y-2">
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="font-bold text-slate-900 text-sm">{shop.name}</div>
                            <div className="text-xs text-slate-500">{shop.owner_name} • {shop.area_name}</div>
                            <div className="text-[11px] text-rose-600 font-semibold mt-0.5">
                              {shop.days_since} {language === 'hi' ? 'दिन पहले अंतिम ऑर्डर' : 'days since last order'}
                              <span className="text-slate-400 font-normal ml-1">
                                ({language === 'hi' ? 'सामान्य चक्र:' : 'usual:'} {shop.usual_interval} {language === 'hi' ? 'दिन' : 'days'})
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 gap-2">
                          <Link
                            href={`/d/shops/${shop.id}/ledger`}
                            className="text-xs font-semibold text-slate-600 hover:text-[#17307A]"
                          >
                            {language === 'hi' ? 'खाता देखें' : 'View Shop'}
                          </Link>

                          <div className="flex items-center gap-1.5">
                            <a
                              href={`https://wa.me/91${shop.phone}?text=${encodeURIComponent(
                                `नमस्ते ${shop.owner_name} जी, आपकी दुकान ${shop.name} के लिए नया थोक माल बुक करने का समय हो गया है। आज के विशेष भाव देखने के लिए हमसे संपर्क करें। - Demo Traders Ratlam`
                              )}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 text-xs font-semibold flex items-center gap-1 transition-colors"
                            >
                              <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                              <span>WhatsApp</span>
                            </a>

                            <button
                              onClick={() => handleNudge(shop.id)}
                              disabled={isNudged}
                              className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                                isNudged
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-[#17307A] text-white hover:bg-[#17307A]/90'
                              }`}
                            >
                              {isNudged ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>{t('nudgeSent')}</span>
                                </>
                              ) : (
                                <>
                                  <Send className="w-3.5 h-3.5" />
                                  <span>{t('sendNudge')}</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
                  <Link
                    href="/d/shops"
                    className="text-xs font-semibold text-[#17307A] hover:underline"
                  >
                    {language === 'hi' ? 'सभी ३० दुकानें देखें →' : 'View all 30 shops →'}
                  </Link>
                  <button
                    onClick={() => setActiveModal(null)}
                    className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold transition-colors"
                  >
                    {language === 'hi' ? 'बंद करें' : 'Close'}
                  </button>
                </div>
              </>
            )}

            {/* ----------------------------------------------------------------- */}
            {/* 5. Modal: WEEKLY VOLUME DRILLDOWN                                */}
            {/* ----------------------------------------------------------------- */}
            {activeModal.type === 'WEEK_DETAIL' && (
              <>
                <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#17307A] flex items-center justify-center shrink-0">
                      <TrendingUp className="w-5 h-5 text-[#F58220]" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-[#17307A]">
                        {activeModal.week.week_label} • {language === 'hi' ? 'साप्ताहिक डिलीवरी विवरण' : 'Weekly Order Volume'}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {activeModal.week.date_range || 'Past 7 days'}
                      </p>
                    </div>
                  </div>
                  <button
                    data-testid="close-drawer-btn"
                    onClick={() => setActiveModal(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                  {/* KPI Grid */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl">
                      <div className="text-[10px] uppercase font-bold text-slate-400">{language === 'hi' ? 'कुल पूर्ण ऑर्डर' : 'Total Orders'}</div>
                      <div className="text-xl font-extrabold text-[#17307A] mt-0.5">{activeModal.week.count}</div>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl">
                      <div className="text-[10px] uppercase font-bold text-slate-400">{language === 'hi' ? 'सप्ताहिक टर्नओवर' : 'Week Turnover'}</div>
                      <div className="text-xl font-extrabold text-slate-900 mt-0.5">{formatPaise(activeModal.week.turnover_paise)}</div>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl">
                      <div className="text-[10px] uppercase font-bold text-slate-400">{language === 'hi' ? 'औसत ऑर्डर मूल्य' : 'Avg Order Value'}</div>
                      <div className="text-sm font-bold text-emerald-700 mt-0.5">{formatPaise(activeModal.week.average_order_paise || 0)}</div>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl">
                      <div className="text-[10px] uppercase font-bold text-slate-400">{language === 'hi' ? 'सक्रिय दुकानें' : 'Active Retailers'}</div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5">{activeModal.week.unique_shops_count || 0} {language === 'hi' ? 'दुकानें' : 'shops'}</div>
                    </div>
                  </div>

                  <div className="text-[11px] font-bold uppercase text-slate-400 tracking-wider pt-1">
                    {language === 'hi' ? 'इस सप्ताह के ऑर्डर' : 'Orders in this period'} ({activeModal.week.count})
                  </div>

                  {(!activeModal.week.orders || activeModal.week.orders.length === 0) ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      {language === 'hi' ? 'इस सप्ताह में कोई ऑर्डर दर्ज नहीं है।' : 'No orders recorded for this period.'}
                    </div>
                  ) : (
                    activeModal.week.orders.map((ord) => (
                      <div key={ord.id} className="p-3 rounded-xl border border-slate-200 hover:border-slate-300 bg-white shadow-2xs flex items-center justify-between">
                        <div>
                          <div className="font-bold text-slate-900 text-xs">{ord.shop_name}</div>
                          <div className="text-[11px] text-slate-500">{ord.area_name} • <span className="font-mono">{ord.order_number}</span></div>
                          <div className="text-[10px] text-slate-400">{ord.created_at}</div>
                        </div>
                        <div className="text-right">
                          <div className="font-bold text-[#17307A] text-xs">{formatPaise(ord.total_paise)}</div>
                          <Link
                            href={`/d/bills/${ord.id}`}
                            className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-slate-600 hover:text-[#17307A] hover:underline mt-0.5"
                          >
                            <span>{language === 'hi' ? 'बिल' : 'Bill'}</span>
                            <ChevronRight className="w-3 h-3" />
                          </Link>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
                  <Link
                    href="/d/analytics"
                    className="text-xs font-semibold text-[#17307A] hover:underline"
                  >
                    {language === 'hi' ? 'संपूर्ण विश्लेषण पृष्ठ खोलें →' : 'View full Analytics page →'}
                  </Link>
                  <button
                    onClick={() => setActiveModal(null)}
                    className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold transition-colors"
                  >
                    {language === 'hi' ? 'बंद करें' : 'Close'}
                  </button>
                </div>
              </>
            )}

            {/* ----------------------------------------------------------------- */}
            {/* 6. Modal: REVENUE BY MARKET AREA DRILLDOWN                       */}
            {/* ----------------------------------------------------------------- */}
            {activeModal.type === 'AREA_DETAIL' && (
              <>
                <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#17307A] flex items-center justify-center shrink-0">
                      <MapPin className="w-5 h-5 text-[#F58220]" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-[#17307A]">
                        {activeModal.area.name}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {language === 'hi' ? 'क्षेत्रीय बिक्री एवं दुकानदार विवरण' : 'Market Area Performance & Retailers'}
                      </p>
                    </div>
                  </div>
                  <button
                    data-testid="close-drawer-btn"
                    onClick={() => setActiveModal(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                  {/* Area Overview Stats */}
                  <div className="grid grid-cols-3 gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                    <div>
                      <div className="text-[10px] uppercase font-bold text-slate-400">{language === 'hi' ? 'क्षेत्र बिक्री' : 'Area Sales'}</div>
                      <div className="text-base font-extrabold text-[#17307A] mt-0.5">{formatPaise(activeModal.area.total_paise)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase font-bold text-slate-400">{language === 'hi' ? 'कुल दुकानें' : 'Retailers'}</div>
                      <div className="text-base font-extrabold text-slate-900 mt-0.5">{activeModal.area.shop_count}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase font-bold text-slate-400">{language === 'hi' ? 'प्रति दुकान' : 'Avg / Shop'}</div>
                      <div className="text-sm font-bold text-emerald-700 mt-0.5">
                        {formatPaise(Math.round(activeModal.area.total_paise / Math.max(1, activeModal.area.shop_count)))}
                      </div>
                    </div>
                  </div>

                  <div className="text-[11px] font-bold uppercase text-slate-400 tracking-wider pt-1">
                    {language === 'hi' ? 'इस क्षेत्र के दुकानदार' : 'Retailers in this market area'} ({activeModal.area.retailers?.length || activeModal.area.shop_count})
                  </div>

                  {(!activeModal.area.retailers || activeModal.area.retailers.length === 0) ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      {language === 'hi' ? 'कोई दुकानदार दर्ज नहीं है।' : 'No retailers found for this area.'}
                    </div>
                  ) : (
                    activeModal.area.retailers.map((ret) => (
                      <div key={ret.id} className="p-3.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-white shadow-2xs space-y-2">
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="font-bold text-slate-900 text-sm">{ret.name}</div>
                            <div className="text-xs text-slate-500">{ret.owner_name} • {ret.phone}</div>
                            <div className="text-[11px] text-slate-400 pt-0.5">
                              {ret.order_count} {language === 'hi' ? 'ऑर्डर दिए गए' : 'orders placed'}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] uppercase font-bold text-slate-400">{language === 'hi' ? 'कुल खरीद' : 'Total Sales'}</div>
                            <div className="font-bold text-[#17307A] text-sm">{formatPaise(ret.total_revenue_paise)}</div>
                            {ret.outstanding_paise > 0 && (
                              <div className="text-[10px] font-bold text-rose-600 mt-0.5">
                                {language === 'hi' ? 'बकाया:' : 'Due:'} {formatPaise(ret.outstanding_paise)}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                          <Link
                            href={`/d/shops/${ret.id}/ledger`}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#17307A] hover:underline"
                          >
                            <FileText className="w-3.5 h-3.5 text-[#17307A]" />
                            <span>{language === 'hi' ? 'दुकानदार बहीखाता खोलें' : 'View Shop Ledger'}</span>
                          </Link>

                          <a
                            href={`https://wa.me/91${ret.phone}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-slate-500 hover:text-emerald-700 text-xs font-medium flex items-center gap-1"
                          >
                            <Phone className="w-3 h-3 text-slate-400" />
                            <span>+91 {ret.phone}</span>
                          </a>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
                  <Link
                    href={`/d/analytics?area=${activeModal.area.id}`}
                    className="text-xs font-semibold text-[#17307A] hover:underline"
                  >
                    {language === 'hi' ? 'क्षेत्रीय विश्लेषण रिपोर्ट खोलें →' : 'Open Area Analytics →'}
                  </Link>
                  <button
                    onClick={() => setActiveModal(null)}
                    className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold transition-colors"
                  >
                    {language === 'hi' ? 'बंद करें' : 'Close'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
