require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const tenant = await prisma.tenant.findFirst({
    where: { id: 'tenant_shree_shyam_alwar' },
    include: { shops: true, categories: true, brands: true },
  });

  if (!tenant) {
    console.error('Tenant not found');
    return;
  }

  const shop = tenant.shops[0];
  const cat = tenant.categories[0];
  const brand = tenant.brands[0];

  // Demo showcase items covering Food, Pharma, and Disposables
  const showcaseItems = [
    { name: 'Refined Soyabean Oil 1L Pouch', hi: 'रिफाइंड सोयाबीन तेल १ लीटर', unit: 'pouch', qty: 20, rate: 11500 },
    { name: 'Chakki Fresh Sharbati Atta 5kg Bag', hi: 'चक्की फ्रेश शरबती आटा ५ किलो', unit: 'bag', qty: 10, rate: 21000 },
    { name: 'Ratlami Sev 500g Pouch', hi: 'रतलामी सेव ५०० ग्राम', unit: 'pouch', qty: 15, rate: 9500 },
    { name: 'Butter Cookies 200g Box', hi: 'मक्खन कुकीज २०० ग्राम', unit: 'box', qty: 12, rate: 4500 },
    { name: 'Paracetamol 650mg Tablets (Strip of 10)', hi: 'पैरासिटामोल ६५० टैबलेट (१० का पत्ता)', unit: 'strip', qty: 30, rate: 2800 },
    { name: 'First Aid Adhesive Bandage (Box of 50)', hi: 'प्राथमिक उपचार बैंडेज (५० का डिब्बा)', unit: 'box', qty: 8, rate: 12000 },
    { name: 'Biodegradable Paper Plates 10-inch (Pack of 50)', hi: 'बायोडिग्रेडेबल पेपर प्लेट्स १० इंच (५० का पैक)', unit: 'pack', qty: 10, rate: 8500 },
    { name: 'Eco Wooden Spoons (Pack of 100)', hi: 'इको वुडन स्पून (१०० का पैक)', unit: 'pack', qty: 10, rate: 7500 },
    { name: 'Aluminium Food Wrapping Foil 18m Roll', hi: 'एल्युमिनियम फूड रैपिंग फॉयल १८ मीटर', unit: 'roll', qty: 15, rate: 11000 },
  ];

  // Check if demo order already exists
  const existingOrder = await prisma.order.findFirst({
    where: { order_number: 'ORD-GST-DEMO' },
  });

  if (existingOrder) {
    await prisma.billEvent.deleteMany({ where: { bill: { order_id: existingOrder.id } } });
    await prisma.bill.deleteMany({ where: { order_id: existingOrder.id } });
    await prisma.orderLine.deleteMany({ where: { order_id: existingOrder.id } });
    await prisma.order.delete({ where: { id: existingOrder.id } });
  }

  // Create products if needed
  const lineData = [];
  let subtotal = 0;

  for (const item of showcaseItems) {
    let tp = await prisma.tenantProduct.findFirst({
      where: { tenant_id: tenant.id, name: item.name },
    });

    if (!tp) {
      const mp = await prisma.masterProduct.create({
        data: {
          category_id: cat.id,
          name: item.name,
          hindi_name: item.hi,
          mrp_paise: item.rate + 2000,
          image_url: '/placeholder-fmcg-1.png',
          base_unit: item.unit,
          default_order_unit: item.unit,
          unit_chain_json: JSON.stringify([{ unit_name: item.unit, multiplier_to_base: 1 }]),
        },
      });

      tp = await prisma.tenantProduct.create({
        data: {
          tenant_id: tenant.id,
          brand_id: brand.id,
          master_product_id: mp.id,
          name: item.name,
          hindi_name: item.hi,
          base_unit: item.unit,
          default_order_unit: item.unit,
          unit_chain_json: JSON.stringify([{ unit_name: item.unit, multiplier_to_base: 1 }]),
          rate_paise: item.rate,
          stock_qty: 500,
        },
      });
    }

    const itemTotal = item.rate * item.qty;
    subtotal += itemTotal;

    lineData.push({
      tenant_id: tenant.id,
      tenant_product_id: tp.id,
      order_unit_name: item.unit,
      display_quantity: item.qty,
      quantity_base: item.qty,
      price_paise_snapshot: item.rate,
    });
  }

  const order = await prisma.order.create({
    data: {
      tenant_id: tenant.id,
      shop_id: shop.id,
      order_number: 'ORD-GST-DEMO',
      status: 'CONFIRMED',
      source: 'RETAILER_APP',
      subtotal_paise: subtotal,
      scheme_discount_paise: 0,
      total_paise: subtotal,
      lines: {
        create: lineData,
      },
    },
  });

  const bill = await prisma.bill.create({
    data: {
      tenant_id: tenant.id,
      shop_id: shop.id,
      order_id: order.id,
      bill_number: 'BILL-GST-DEMO',
      total_paise: subtotal,
      upi_reference: `tr_gstdemo_${Date.now()}`,
      upi_string: `upi://pay?pa=demo@invalid&pn=Demo%20Traders&am=${(subtotal / 100).toFixed(2)}&cu=INR&tn=Bill%20BILL-GST-DEMO`,
    },
  });

  console.log('Showcase GST bill created successfully:', {
    billId: bill.id,
    billNumber: bill.bill_number,
    totalPaise: bill.total_paise,
    shopName: shop.name,
  });
}

main().catch(console.error).finally(() => prisma.$disconnect());
