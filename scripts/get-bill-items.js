require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const bill = await prisma.bill.findFirst({
    where: { bill_number: 'BILL-20261116-0210' },
    include: {
      tenant: true,
      shop: true,
      order: {
        include: {
          lines: {
            include: {
              tenant_product: {
                include: {
                  master_product: {
                    include: { category: true }
                  }
                }
              }
            }
          }
        }
      }
    }
  });

  if (!bill) {
    console.log('Not found');
    return;
  }

  console.log('Bill:', bill.bill_number, 'Shop:', bill.shop.name);
  console.log('Lines count:', bill.order.lines.length);
  for (const l of bill.order.lines) {
    console.log('-', l.tenant_product.name || l.tenant_product.master_product.name, 'Qty:', l.display_quantity, 'Rate:', l.price_paise_snapshot / 100);
  }
}

main().finally(() => prisma.$disconnect());
