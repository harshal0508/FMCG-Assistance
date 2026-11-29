import { describe, it, expect } from 'vitest';
import { getHsnGstForProduct, calculateGstForBill } from '@/lib/services/gst';

describe('HSN Code and Statutory GST Service', () => {
  describe('Product HSN & GST Resolution', () => {
    it('correctly maps Food & Kirana items', () => {
      const oil = getHsnGstForProduct('Refined Soyabean Oil 1L Pouch', 'Edible Oil & Ghee');
      expect(oil.hsnCode).toBe('1507');
      expect(oil.gstRatePercent).toBe(5);
      expect(oil.categoryType).toBe('FOOD');

      const atta = getHsnGstForProduct('Chakki Fresh Sharbati Atta 5kg Bag', 'Staples & Grains');
      expect(atta.hsnCode).toBe('1101');
      expect(atta.gstRatePercent).toBe(5);

      const sev = getHsnGstForProduct('Ratlami Sev 500g Pouch', 'Snacks & Biscuits');
      expect(sev.hsnCode).toBe('2106');
      expect(sev.gstRatePercent).toBe(12);

      const biscuit = getHsnGstForProduct('Butter Cookies 200g Box', 'Snacks & Biscuits');
      expect(biscuit.hsnCode).toBe('1905');
      expect(biscuit.gstRatePercent).toBe(18);
    });

    it('correctly maps Pharmaceutical & Healthcare items', () => {
      const paracetamol = getHsnGstForProduct('Paracetamol 650mg Tablets (Strip of 10)', 'Healthcare');
      expect(paracetamol.hsnCode).toBe('3004');
      expect(paracetamol.gstRatePercent).toBe(12);
      expect(paracetamol.categoryType).toBe('PHARMA');

      const coughSyrup = getHsnGstForProduct('Honey Herbal Cough Syrup 100ml', 'Healthcare');
      expect(coughSyrup.hsnCode).toBe('3004');
      expect(coughSyrup.gstRatePercent).toBe(12);

      const bandage = getHsnGstForProduct('First Aid Adhesive Bandage (Box of 50)', 'First Aid');
      expect(bandage.hsnCode).toBe('3005');
      expect(bandage.gstRatePercent).toBe(12);

      const gloves = getHsnGstForProduct('Surgical Latex Gloves (Pack of 100)', 'Medical Supplies');
      expect(gloves.hsnCode).toBe('4015');
      expect(gloves.gstRatePercent).toBe(12);
    });

    it('correctly maps Disposables & Food Packaging items', () => {
      const paperPlates = getHsnGstForProduct('Biodegradable Paper Plates 10-inch (Pack of 50)', 'Packaging');
      expect(paperPlates.hsnCode).toBe('4823');
      expect(paperPlates.gstRatePercent).toBe(12);
      expect(paperPlates.categoryType).toBe('DISPOSABLES');

      const paperCups = getHsnGstForProduct('Hot Tea Paper Cups 150ml (100 Pieces)', 'Packaging');
      expect(paperCups.hsnCode).toBe('4823');
      expect(paperCups.gstRatePercent).toBe(12);

      const woodenSpoons = getHsnGstForProduct('Eco Wooden Spoons (Pack of 100)', 'Cutlery');
      expect(woodenSpoons.hsnCode).toBe('4419');
      expect(woodenSpoons.gstRatePercent).toBe(12);

      const plasticContainers = getHsnGstForProduct('Disposable Plastic Takeaway Containers 500ml', 'Packaging');
      expect(plasticContainers.hsnCode).toBe('3924');
      expect(plasticContainers.gstRatePercent).toBe(18);

      const aluFoil = getHsnGstForProduct('Aluminium Food Wrapping Foil 18m Roll', 'Packaging');
      expect(aluFoil.hsnCode).toBe('7607');
      expect(aluFoil.gstRatePercent).toBe(18);

      const donaPattal = getHsnGstForProduct('Natural Areca Leaf Dona and Pattal (Pack of 100)', 'Eco Dining');
      expect(donaPattal.hsnCode).toBe('1404');
      expect(donaPattal.gstRatePercent).toBe(0);
    });

    it('honors custom explicit HSN and rate overrides', () => {
      const custom = getHsnGstForProduct('Specialty Chemical Pack', 'General', null, '3824', 18);
      expect(custom.hsnCode).toBe('3824');
      expect(custom.gstRatePercent).toBe(18);
    });
  });

  describe('calculateGstForBill', () => {
    it('computes taxable values, CGST, SGST and GSTR-1 HSN summary accurately', () => {
      const lines = [
        {
          id: 'line-1',
          name: 'Soyabean Oil 1L Pouch',
          unit: 'pouch',
          quantity: 20,
          ratePaise: 11500, // ₹115.00 -> ₹2,300.00
        },
        {
          id: 'line-2',
          name: 'Ratlami Sev 500g',
          unit: 'pouch',
          quantity: 10,
          ratePaise: 8000, // ₹80.00 -> ₹800.00
        },
        {
          id: 'line-3',
          name: 'Paracetamol Tablets',
          unit: 'box',
          quantity: 5,
          ratePaise: 15000, // ₹150.00 -> ₹750.00
        },
        {
          id: 'line-4',
          name: 'Paper Cups 150ml',
          unit: 'pack',
          quantity: 4,
          ratePaise: 6000, // ₹60.00 -> ₹240.00
        },
      ];

      const result = calculateGstForBill(lines);

      // Taxable Subtotal: 230000 + 80000 + 75000 + 24000 = 409000 (₹4,090.00)
      expect(result.taxableSubtotalPaise).toBe(409000);

      // Oil 5%: ₹2,300 -> 2.5% CGST (₹57.50 = 5750 paise), 2.5% SGST (₹57.50 = 5750 paise)
      // Sev 12%: ₹800 -> 6% CGST (₹48.00 = 4800 paise), 6% SGST (₹48.00 = 4800 paise)
      // Paracetamol 12%: ₹750 -> 6% CGST (₹45.00 = 4500 paise), 6% SGST (₹45.00 = 4500 paise)
      // Paper Cups 12%: ₹240 -> 6% CGST (₹14.40 -> 1440 paise), 6% SGST (1440 paise)

      expect(result.taxLines[0].cgstPaise).toBe(5750);
      expect(result.taxLines[0].sgstPaise).toBe(5750);
      expect(result.taxLines[0].lineTotalPaise).toBe(230000 + 5750 + 5750);

      // Verify grand totals
      expect(result.grandTotalPaise).toBe(result.taxableSubtotalPaise + result.grandTaxPaise);

      // Verify HSN Summary has groups for HSN 1507 (5%), 2106 (12%), 3004 (12%), 4823 (12%)
      expect(result.hsnSummary.length).toBe(4);
      const hsnCodes = result.hsnSummary.map((h) => h.hsnCode);
      expect(hsnCodes).toContain('1507');
      expect(hsnCodes).toContain('2106');
      expect(hsnCodes).toContain('3004');
      expect(hsnCodes).toContain('4823');
    });
  });
});
