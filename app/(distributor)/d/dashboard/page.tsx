import { prisma } from '@/lib/db/prisma';
import { getQuietShops } from '@/lib/services/quiet-shops';
import { OrderStatus, ShopStatus } from '@prisma/client';
import DashboardView from '@/components/distributor/dashboard-view';

export const revalidate = 10;

export default async function DistributorDashboardPage() {
  const tenantId = 'tenant_shree_shyam_alwar';
  const tenantTimezone = 'Asia/Kolkata';
  const now = new Date();
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: tenantTimezone }).format(now);
  const eightWeeksAgo = new Date(now.getTime() - 8 * 7 * 86400000);

  // Execute all independent database queries in parallel
  const [allOrders, bills, quietShopsResult, schedules, areas, ordersForTrend] = await Promise.all([
    prisma.order.findMany({
      where: { tenant_id: tenantId },
      include: {
        shop: {
          include: { area: true },
        },
      },
      orderBy: { created_at: 'desc' },
    }),
    prisma.bill.findMany({
      where: { tenant_id: tenantId },
      include: {
        allocations: true,
        shop: {
          include: { area: true },
        },
      },
    }),
    getQuietShops(tenantId),
    prisma.routeSchedule.findMany({
      where: { tenant_id: tenantId, is_active: true },
      include: {
        route_group: {
          include: {
            route_areas: {
              include: { area: true },
            },
          },
        },
      },
    }),
    prisma.area.findMany({
      where: { tenant_id: tenantId },
      include: {
        shops: {
          include: {
            orders: {
              where: { status: { not: OrderStatus.CANCELLED } },
              select: { total_paise: true },
            },
          },
        },
      },
    }),
    prisma.order.findMany({
      where: {
        tenant_id: tenantId,
        status: { not: OrderStatus.CANCELLED },
        created_at: { gte: eightWeeksAgo },
      },
      select: {
        id: true,
        order_number: true,
        created_at: true,
        total_paise: true,
        status: true,
        shop: {
          select: {
            id: true,
            name: true,
            owner_name: true,
            phone: true,
            area: { select: { name: true } },
          },
        },
      },
      orderBy: { created_at: 'desc' },
    }),
  ]);

  // 1. Calculate Today's Orders (strictly excluding CANCELLED)
  const ordersToday = allOrders.filter((o) => {
    const oDate = new Intl.DateTimeFormat('en-CA', { timeZone: tenantTimezone }).format(o.created_at);
    return oDate === todayStr && o.status !== OrderStatus.CANCELLED;
  });
  const ordersTodayCount = ordersToday.length;
  const ordersTodayTurnoverPaise = ordersToday.reduce((sum, o) => sum + o.total_paise, 0);

  const ordersTodayList = ordersToday.map((o) => ({
    id: o.id,
    order_number: o.order_number,
    shop_name: o.shop.name,
    owner_name: o.shop.owner_name,
    phone: o.shop.phone,
    area_name: o.shop.area?.name || 'Ratlam',
    total_paise: o.total_paise,
    status: o.status,
    created_at: new Intl.DateTimeFormat('en-IN', {
      timeZone: tenantTimezone,
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: 'numeric',
      hour12: true,
    }).format(o.created_at),
  }));

  // 2. Orders To Pack (CONFIRMED & RECEIVED)
  const toPackOrders = allOrders
    .filter((o) => o.status === OrderStatus.CONFIRMED || o.status === OrderStatus.RECEIVED)
    .map((o) => ({
      id: o.id,
      order_number: o.order_number,
      shop_name: o.shop.name,
      owner_name: o.shop.owner_name,
      phone: o.shop.phone,
      area_name: o.shop.area?.name || 'Ratlam',
      total_paise: o.total_paise,
      status: o.status,
      created_at: new Intl.DateTimeFormat('en-IN', {
        timeZone: tenantTimezone,
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: 'numeric',
        hour12: true,
      }).format(o.created_at),
    }));
  const toPackCount = toPackOrders.length;

  // 3. Outstanding Balance To Collect & Grouping by Shop
  const pendingCollectionMap: Record<
    string,
    {
      shop_id: string;
      shop_name: string;
      owner_name: string;
      phone: string;
      area_name: string;
      unpaid_bills_count: number;
      outstanding_paise: number;
    }
  > = {};

  let toCollectPaise = 0;
  for (const b of bills) {
    const paid = b.allocations.reduce((acc, a) => acc + a.amount_paise, 0);
    const due = Math.max(0, b.total_paise - paid);
    if (due > 0) {
      toCollectPaise += due;
      if (!pendingCollectionMap[b.shop_id]) {
        pendingCollectionMap[b.shop_id] = {
          shop_id: b.shop_id,
          shop_name: b.shop.name,
          owner_name: b.shop.owner_name,
          phone: b.shop.phone,
          area_name: b.shop.area?.name || 'Ratlam',
          unpaid_bills_count: 0,
          outstanding_paise: 0,
        };
      }
      pendingCollectionMap[b.shop_id].unpaid_bills_count += 1;
      pendingCollectionMap[b.shop_id].outstanding_paise += due;
    }
  }

  const pendingCollectionList = Object.values(pendingCollectionMap).sort(
    (a, b) => b.outstanding_paise - a.outstanding_paise
  );

  // 4. Quiet Shops (A10: Uses median ordering interval, strictly ignores cancelled orders)
  const quietShopsList = quietShopsResult.map((q) => ({
    id: q.shopId,
    name: q.name,
    owner_name: q.ownerName,
    phone: q.phone,
    area_name: q.areaName,
    days_since: q.daysSinceLastOrder,
    usual_interval: q.medianIntervalDays,
    is_quiet: true,
  }));

  // 5. Today's Delivery Route
  const dayOfWeek = now.getDay();
  const activeSchedule =
    schedules.find((s) => s.delivery_day_of_week === dayOfWeek) || schedules[0];
  const routeAreas =
    activeSchedule?.route_group?.route_areas?.map((ra) => ra.area.name) || [
      'Manek Chowk & Chandni Chowk',
      'Station Road & Do Batti',
    ];

  // 6. Recent Orders (Top 6)
  const recentOrders = allOrders.slice(0, 6).map((o) => ({
    id: o.id,
    order_number: o.order_number,
    shop_name: o.shop.name,
    area_name: o.shop.area?.name || 'Ratlam',
    total_paise: o.total_paise,
    status: o.status,
    source: o.source,
    created_at: new Intl.DateTimeFormat('en-IN', {
      timeZone: tenantTimezone,
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: 'numeric',
      hour12: true,
    }).format(o.created_at),
  }));

  // 7. Revenue by Market Area (strictly EXCLUDING cancelled orders)
  const areaRevenue = areas
    .map((a) => {
      let areaTotalPaise = 0;
      const retailers = a.shops.map((s) => {
        const shopRev = s.orders.reduce((sum, o) => sum + o.total_paise, 0);
        areaTotalPaise += shopRev;
        const shopUnpaid = pendingCollectionMap[s.id]?.outstanding_paise || 0;
        return {
          id: s.id,
          name: s.name,
          owner_name: s.owner_name,
          phone: s.phone,
          order_count: s.orders.length,
          total_revenue_paise: shopRev,
          outstanding_paise: shopUnpaid,
        };
      }).sort((x, y) => y.total_revenue_paise - x.total_revenue_paise);

      return {
        id: a.id,
        name: a.name,
        total_paise: areaTotalPaise,
        shop_count: a.shops.length,
        active_shop_count: retailers.filter((r) => r.order_count > 0).length,
        retailers,
      };
    })
    .sort((a, b) => b.total_paise - a.total_paise);

  // 8. Weekly Trend with detailed orders and date ranges
  const weeklyTrend = [];
  for (let w = 7; w >= 0; w--) {
    const wStart = new Date(now.getTime() - (w + 1) * 7 * 86400000);
    const wEnd = new Date(now.getTime() - w * 7 * 86400000);
    const inWk = ordersForTrend.filter((o) => o.created_at >= wStart && o.created_at < wEnd);
    const turnover_paise = inWk.reduce((acc, o) => acc + o.total_paise, 0);
    const uniqueShops = new Set(inWk.map((o) => o.shop.id)).size;

    const startFmt = new Intl.DateTimeFormat('en-IN', {
      timeZone: tenantTimezone,
      day: 'numeric',
      month: 'short',
    }).format(wStart);
    const endFmt = new Intl.DateTimeFormat('en-IN', {
      timeZone: tenantTimezone,
      day: 'numeric',
      month: 'short',
    }).format(wEnd);

    weeklyTrend.push({
      week_index: w,
      week_label: w === 0 ? 'This Wk' : `Wk -${w}`,
      date_range: `${startFmt} – ${endFmt}`,
      count: inWk.length,
      turnover_paise,
      average_order_paise: inWk.length > 0 ? Math.round(turnover_paise / inWk.length) : 0,
      unique_shops_count: uniqueShops,
      orders: inWk.slice(0, 20).map((o) => ({
        id: o.id,
        order_number: o.order_number,
        shop_name: o.shop.name,
        owner_name: o.shop.owner_name,
        phone: o.shop.phone,
        area_name: o.shop.area?.name || 'Ratlam',
        total_paise: o.total_paise,
        status: o.status,
        created_at: new Intl.DateTimeFormat('en-IN', {
          timeZone: tenantTimezone,
          day: 'numeric',
          month: 'short',
        }).format(o.created_at),
      })),
    });
  }

  return (
    <DashboardView
      metrics={{
        ordersTodayCount,
        ordersTodayTurnoverPaise,
        ordersTodayList,
        toPackCount,
        toPackOrders,
        toCollectPaise,
        pendingCollectionList,
        quietShopsCount: quietShopsList.length,
        quietShopsList,
      }}
      todaysRoute={{
        routeName: activeSchedule?.route_group?.name || 'Daily Mandi Delivery Express',
        cutoffTime: activeSchedule?.order_cutoff_time || '11:30 AM',
        areas: routeAreas,
        packingReadinessPercent: 88,
        readyToDeliverOrders: 22,
        totalRouteOrders: 25,
      }}
      recentOrders={recentOrders}
      quietShops={quietShopsList.slice(0, 5)}
      areaRevenue={areaRevenue}
      weeklyTrend={weeklyTrend}
    />
  );
}
