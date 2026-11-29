/**
 * HSN Code & Statutory GST Calculation Engine
 * Supports Food & Kirana, Pharmaceutical & Healthcare, and Disposables & Packaging.
 */

export type GstCategoryType = 'FOOD' | 'PHARMA' | 'DISPOSABLES' | 'GENERAL';

export interface HsnGstInfo {
  hsnCode: string;
  gstRatePercent: number; // 0, 5, 12, 18, 28
  categoryType: GstCategoryType;
  descriptionEn: string;
  descriptionHi: string;
}

export interface TaxLineItem {
  id: string;
  name: string;
  hindiName?: string | null;
  unit: string;
  quantity: number;
  ratePaise: number; // Taxable PTR
  taxableAmountPaise: number;
  hsnCode: string;
  gstRatePercent: number;
  cgstRatePercent: number;
  sgstRatePercent: number;
  cgstPaise: number;
  sgstPaise: number;
  totalTaxPaise: number;
  lineTotalPaise: number;
}

export interface HsnSummaryGroup {
  hsnCode: string;
  descriptionEn: string;
  descriptionHi: string;
  gstRatePercent: number;
  cgstRatePercent: number;
  sgstRatePercent: number;
  taxableAmountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  totalTaxPaise: number;
}

export interface BillGstCalculation {
  taxableSubtotalPaise: number;
  totalCgstPaise: number;
  totalSgstPaise: number;
  grandTaxPaise: number;
  grandTotalPaise: number;
  hsnSummary: HsnSummaryGroup[];
  taxLines: TaxLineItem[];
}

/**
 * Standard HSN mapping dictionary covering:
 * 1. Food, Kirana & Staples
 * 2. Pharmaceutical & Healthcare
 * 3. Disposables, Cutlery & Packaging
 */
const HSN_DICTIONARY: Record<string, HsnGstInfo> = {
  // --- FOOD & KIRANA ---
  'EDIBLE_OIL': {
    hsnCode: '1507',
    gstRatePercent: 5,
    categoryType: 'FOOD',
    descriptionEn: 'Edible Vegetable Oil & Fats',
    descriptionHi: 'खाद्य तेल एवं वसा',
  },
  'STAPLES_GRAIN': {
    hsnCode: '1101',
    gstRatePercent: 5,
    categoryType: 'FOOD',
    descriptionEn: 'Wheat Flour, Atta & Grains (Packaged)',
    descriptionHi: 'गेहूं आटा, मैदा एवं खाद्यान्न',
  },
  'PULSES': {
    hsnCode: '0713',
    gstRatePercent: 5,
    categoryType: 'FOOD',
    descriptionEn: 'Pulses & Legumes (Pre-packaged)',
    descriptionHi: 'दालें एवं दलहन',
  },
  'UNBRANDED_GRAIN': {
    hsnCode: '1001',
    gstRatePercent: 0,
    categoryType: 'FOOD',
    descriptionEn: 'Loose Grains & Cereals (Nil Rate)',
    descriptionHi: 'खुला खाद्यान्न (कर मुक्त)',
  },
  'SPICES_TEA': {
    hsnCode: '0902',
    gstRatePercent: 5,
    categoryType: 'FOOD',
    descriptionEn: 'Tea, Coffee & Whole Spices',
    descriptionHi: 'चाय, कॉफी एवं साबुत मसाले',
  },
  'GROUND_SPICES': {
    hsnCode: '0910',
    gstRatePercent: 5,
    categoryType: 'FOOD',
    descriptionEn: 'Ground Spices & Masala Blends',
    descriptionHi: 'पिसे मसाले एवं मसाला मिश्रण',
  },
  'SUGAR_JAGGERY': {
    hsnCode: '1701',
    gstRatePercent: 5,
    categoryType: 'FOOD',
    descriptionEn: 'Refined Sugar & Natural Jaggery',
    descriptionHi: 'शक्कर एवं गुड़',
  },
  'SNACKS_NAMKEEN': {
    hsnCode: '2106',
    gstRatePercent: 12,
    categoryType: 'FOOD',
    descriptionEn: 'Namkeen, Sev, Chips & Extruded Snacks',
    descriptionHi: 'नमकीन, सेव, वेफर्स एवं स्नैक्स',
  },
  'BAKERY_BISCUITS': {
    hsnCode: '1905',
    gstRatePercent: 18,
    categoryType: 'FOOD',
    descriptionEn: 'Biscuits, Rusks & Bakery Products',
    descriptionHi: 'बिस्कुट, टोस्ट एवं बेकरी उत्पाद',
  },
  'CONFECTIONERY': {
    hsnCode: '1806',
    gstRatePercent: 18,
    categoryType: 'FOOD',
    descriptionEn: 'Chocolates & Sugar Confectionery',
    descriptionHi: 'चॉकलेट एवं मिष्ठान',
  },
  'PERSONAL_HOME_CARE': {
    hsnCode: '3402',
    gstRatePercent: 18,
    categoryType: 'GENERAL',
    descriptionEn: 'Detergents, Soaps & Cleaning Preparations',
    descriptionHi: 'डिटर्जेंट, साबुन एवं सफाई उत्पाद',
  },

  // --- PHARMACEUTICAL & HEALTHCARE ---
  'PHARMA_MEDICINE': {
    hsnCode: '3004',
    gstRatePercent: 12,
    categoryType: 'PHARMA',
    descriptionEn: 'Medicaments, Formulations, Syrups & Tablets',
    descriptionHi: 'दवाइयां, सिरप एवं गोलियां',
  },
  'PHARMA_FIRST_AID': {
    hsnCode: '3005',
    gstRatePercent: 12,
    categoryType: 'PHARMA',
    descriptionEn: 'Bandages, Cotton & Antiseptic Dressings',
    descriptionHi: 'बैंडेज, रुई एवं एंटीसेप्टिक ड्रेसिंग',
  },
  'PHARMA_LIFE_SAVING': {
    hsnCode: '3004',
    gstRatePercent: 5,
    categoryType: 'PHARMA',
    descriptionEn: 'Critical Life-Saving Formulations',
    descriptionHi: 'जीवन रक्षक दवाइयां (५%)',
  },
  'PHARMA_DEVICES': {
    hsnCode: '9018',
    gstRatePercent: 12,
    categoryType: 'PHARMA',
    descriptionEn: 'Medical Devices, Thermometers & Monitors',
    descriptionHi: 'चिकित्सा उपकरण एवं थर्मामीटर',
  },
  'PHARMA_GLOVES': {
    hsnCode: '4015',
    gstRatePercent: 12,
    categoryType: 'PHARMA',
    descriptionEn: 'Surgical & Examination Latex Gloves',
    descriptionHi: 'सर्जिकल एवं मेडिकल दस्ताने',
  },

  // --- DISPOSABLES, CUTLERY & PACKAGING ---
  'DISPOSABLE_PAPER': {
    hsnCode: '4823',
    gstRatePercent: 12,
    categoryType: 'DISPOSABLES',
    descriptionEn: 'Paper Plates, Cups, Bowls & Napkins',
    descriptionHi: 'डिस्पोजेबल पेपर प्लेट, कप एवं दोने',
  },
  'DISPOSABLE_WOODEN': {
    hsnCode: '4419',
    gstRatePercent: 12,
    categoryType: 'DISPOSABLES',
    descriptionEn: 'Wooden Cutlery, Spoons, Forks & Sticks',
    descriptionHi: 'लकड़ी की चम्मचें, कांटे एवं स्टिक',
  },
  'DISPOSABLE_PLASTIC': {
    hsnCode: '3924',
    gstRatePercent: 18,
    categoryType: 'DISPOSABLES',
    descriptionEn: 'Plastic Disposable Tableware & Containers',
    descriptionHi: 'प्लास्टिक डिस्पोजेबल बर्तन एवं डिब्बे',
  },
  'ALUMINIUM_FOIL': {
    hsnCode: '7607',
    gstRatePercent: 18,
    categoryType: 'DISPOSABLES',
    descriptionEn: 'Aluminium Food Wrapping Foil & Containers',
    descriptionHi: 'एल्युमिनियम फॉयल एवं कंटेनर',
  },
  'ARECA_LEAF_BIO': {
    hsnCode: '1404',
    gstRatePercent: 0,
    categoryType: 'DISPOSABLES',
    descriptionEn: 'Natural Areca & Sal Leaf Plates (Dona-Pattal)',
    descriptionHi: 'प्राकृतिक पत्तल एवं दोना (कर मुक्त)',
  },
  'PACKAGING_BOXES': {
    hsnCode: '4819',
    gstRatePercent: 12,
    categoryType: 'DISPOSABLES',
    descriptionEn: 'Corrugated Boxes & Paper Packaging',
    descriptionHi: 'कार्टन बॉक्स एवं पैकेजिंग सामग्री',
  },
};

/**
 * Intelligent keyword matching to determine HSN Code & statutory GST rate
 */
export function getHsnGstForProduct(
  productName: string,
  categoryName?: string | null,
  subGroup?: string | null,
  customHsn?: string | null,
  customGstRate?: number | null
): HsnGstInfo {
  // If explicitly specified by product data, honor it
  if (customHsn && typeof customGstRate === 'number') {
    const matched = Object.values(HSN_DICTIONARY).find((item) => item.hsnCode === customHsn);
    return {
      hsnCode: customHsn,
      gstRatePercent: customGstRate,
      categoryType: matched?.categoryType || 'GENERAL',
      descriptionEn: matched?.descriptionEn || `Goods under HSN ${customHsn}`,
      descriptionHi: matched?.descriptionHi || `एचएसएन ${customHsn} के अंतर्गत माल`,
    };
  }

  const prod = productName.toLowerCase();
  const cat = (categoryName || '').toLowerCase();
  const sub = (subGroup || '').toLowerCase();
  const query = `${prod} ${cat} ${sub}`;

  // 1. DISPOSABLES & FOOD PACKAGING (Check product name and query)
  if (
    query.includes('areca') ||
    query.includes('pattal') ||
    query.includes('dona') ||
    query.includes('sal leaf') ||
    query.includes('leaf plate')
  ) {
    return HSN_DICTIONARY['ARECA_LEAF_BIO'];
  }

  if (
    query.includes('aluminium foil') ||
    query.includes('aluminum foil') ||
    query.includes('silver foil') ||
    query.includes('foil container') ||
    query.includes('wrapping foil')
  ) {
    return HSN_DICTIONARY['ALUMINIUM_FOIL'];
  }

  if (
    query.includes('paper cup') ||
    query.includes('paper glass') ||
    query.includes('paper plate') ||
    query.includes('paper bowl') ||
    query.includes('paper napkin') ||
    query.includes('tissue paper') ||
    query.includes('paper straw')
  ) {
    return HSN_DICTIONARY['DISPOSABLE_PAPER'];
  }

  if (
    query.includes('wooden spoon') ||
    query.includes('wooden fork') ||
    query.includes('wooden cutlery') ||
    query.includes('ice cream stick') ||
    query.includes('toothpick')
  ) {
    return HSN_DICTIONARY['DISPOSABLE_WOODEN'];
  }

  if (
    query.includes('plastic spoon') ||
    query.includes('plastic fork') ||
    query.includes('disposable container') ||
    query.includes('takeaway container') ||
    query.includes('meal tray') ||
    query.includes('plastic cup')
  ) {
    return HSN_DICTIONARY['DISPOSABLE_PLASTIC'];
  }

  if (query.includes('corrugated') || query.includes('carton box') || query.includes('paper bag')) {
    return HSN_DICTIONARY['PACKAGING_BOXES'];
  }

  // 2. PHARMACEUTICAL & HEALTHCARE
  if (
    query.includes('bandage') ||
    query.includes('cotton') ||
    query.includes('antiseptic') ||
    query.includes('dettol') ||
    query.includes('savlon') ||
    query.includes('betadine') ||
    query.includes('dressing')
  ) {
    return HSN_DICTIONARY['PHARMA_FIRST_AID'];
  }

  if (query.includes('glove') || query.includes('latex')) {
    return HSN_DICTIONARY['PHARMA_GLOVES'];
  }

  if (query.includes('thermometer') || query.includes('bp monitor') || query.includes('syringe')) {
    return HSN_DICTIONARY['PHARMA_DEVICES'];
  }

  if (
    query.includes('syrup') ||
    query.includes('tablet') ||
    query.includes('capsule') ||
    query.includes('paracetamol') ||
    query.includes('cough') ||
    query.includes('pain') ||
    query.includes('pharma') ||
    query.includes('medicine') ||
    query.includes('antacid') ||
    query.includes('antibiotic') ||
    query.includes('tonic')
  ) {
    return HSN_DICTIONARY['PHARMA_MEDICINE'];
  }

  // 3. FOOD, STAPLES & KIRANA - Product-first specificity
  if (
    prod.includes('biscuit') ||
    prod.includes('cookie') ||
    prod.includes('rusk') ||
    prod.includes('toast') ||
    prod.includes('bakery') ||
    prod.includes('cake')
  ) {
    return HSN_DICTIONARY['BAKERY_BISCUITS'];
  }

  if (
    prod.includes('sev') ||
    prod.includes('namkeen') ||
    prod.includes('bhujia') ||
    prod.includes('wafer') ||
    prod.includes('chips') ||
    prod.includes('mixture') ||
    prod.includes('fryums')
  ) {
    return HSN_DICTIONARY['SNACKS_NAMKEEN'];
  }

  if (
    /\b(oil|tel|ghee|vanaspati)\b/i.test(prod) ||
    prod.includes('soyabean') ||
    prod.includes('mustard') ||
    prod.includes('sunflower')
  ) {
    return HSN_DICTIONARY['EDIBLE_OIL'];
  }

  if (
    prod.includes('dal') ||
    prod.includes('chana') ||
    prod.includes('moong') ||
    prod.includes('pulse')
  ) {
    return HSN_DICTIONARY['PULSES'];
  }

  if (
    prod.includes('atta') ||
    prod.includes('flour') ||
    prod.includes('maida') ||
    prod.includes('suji') ||
    prod.includes('besan') ||
    prod.includes('rice') ||
    prod.includes('wheat')
  ) {
    return HSN_DICTIONARY['STAPLES_GRAIN'];
  }

  if (prod.includes('tea') || prod.includes('chai') || prod.includes('coffee')) {
    return HSN_DICTIONARY['SPICES_TEA'];
  }

  if (
    prod.includes('mirch') ||
    prod.includes('haldi') ||
    prod.includes('dhaniya') ||
    prod.includes('jeera') ||
    prod.includes('masala') ||
    prod.includes('spice')
  ) {
    return HSN_DICTIONARY['GROUND_SPICES'];
  }

  if (prod.includes('sugar') || prod.includes('shakk') || prod.includes('jaggery') || prod.includes('gur')) {
    return HSN_DICTIONARY['SUGAR_JAGGERY'];
  }

  if (prod.includes('chocolate') || prod.includes('candy') || prod.includes('toffee')) {
    return HSN_DICTIONARY['CONFECTIONERY'];
  }

  // Broad category fallbacks
  if (cat.includes('oil')) {
    return HSN_DICTIONARY['EDIBLE_OIL'];
  }
  if (cat.includes('staple') || cat.includes('grain')) {
    return HSN_DICTIONARY['STAPLES_GRAIN'];
  }
  if (cat.includes('beverage') || cat.includes('tea')) {
    return HSN_DICTIONARY['SPICES_TEA'];
  }
  if (cat.includes('spice')) {
    return HSN_DICTIONARY['GROUND_SPICES'];
  }
  if (cat.includes('snack') || cat.includes('biscuit')) {
    return HSN_DICTIONARY['SNACKS_NAMKEEN'];
  }

  if (
    query.includes('soap') ||
    query.includes('detergent') ||
    query.includes('cleaner') ||
    query.includes('dishwash') ||
    query.includes('toothpaste') ||
    query.includes('shampoo') ||
    query.includes('laundry')
  ) {
    return HSN_DICTIONARY['PERSONAL_HOME_CARE'];
  }

  // Default fallback for FMCG Wholesale: Snacks/Groceries 12%
  return HSN_DICTIONARY['SNACKS_NAMKEEN'];
}

/**
 * Calculates line-level and bill-level GST breakdown with GSTR-1 compliant HSN summary
 */
export function calculateGstForBill(
  lines: {
    id: string;
    name: string;
    hindiName?: string | null;
    unit: string;
    quantity: number;
    ratePaise: number;
    hsnCode?: string | null;
    gstRatePercent?: number | null;
    categoryName?: string | null;
    subGroup?: string | null;
  }[]
): BillGstCalculation {
  const taxLines: TaxLineItem[] = [];
  const hsnMap = new Map<string, HsnSummaryGroup>();

  let taxableSubtotalPaise = 0;
  let totalCgstPaise = 0;
  let totalSgstPaise = 0;

  for (const line of lines) {
    const hsnInfo = getHsnGstForProduct(
      line.name,
      line.categoryName,
      line.subGroup,
      line.hsnCode,
      line.gstRatePercent
    );

    const taxableAmountPaise = Math.round(line.ratePaise * line.quantity);
    taxableSubtotalPaise += taxableAmountPaise;

    const halfGstRate = hsnInfo.gstRatePercent / 2;
    const cgstPaise = Math.round((taxableAmountPaise * halfGstRate) / 100);
    const sgstPaise = Math.round((taxableAmountPaise * halfGstRate) / 100);
    const totalTaxPaise = cgstPaise + sgstPaise;
    const lineTotalPaise = taxableAmountPaise + totalTaxPaise;

    totalCgstPaise += cgstPaise;
    totalSgstPaise += sgstPaise;

    taxLines.push({
      id: line.id,
      name: line.name,
      hindiName: line.hindiName,
      unit: line.unit,
      quantity: line.quantity,
      ratePaise: line.ratePaise,
      taxableAmountPaise,
      hsnCode: hsnInfo.hsnCode,
      gstRatePercent: hsnInfo.gstRatePercent,
      cgstRatePercent: halfGstRate,
      sgstRatePercent: halfGstRate,
      cgstPaise,
      sgstPaise,
      totalTaxPaise,
      lineTotalPaise,
    });

    // Accumulate HSN summary group
    const hsnKey = `${hsnInfo.hsnCode}_${hsnInfo.gstRatePercent}`;
    const existing = hsnMap.get(hsnKey);
    if (existing) {
      existing.taxableAmountPaise += taxableAmountPaise;
      existing.cgstPaise += cgstPaise;
      existing.sgstPaise += sgstPaise;
      existing.totalTaxPaise += totalTaxPaise;
    } else {
      hsnMap.set(hsnKey, {
        hsnCode: hsnInfo.hsnCode,
        descriptionEn: hsnInfo.descriptionEn,
        descriptionHi: hsnInfo.descriptionHi,
        gstRatePercent: hsnInfo.gstRatePercent,
        cgstRatePercent: halfGstRate,
        sgstRatePercent: halfGstRate,
        taxableAmountPaise,
        cgstPaise,
        sgstPaise,
        totalTaxPaise,
      });
    }
  }

  const grandTaxPaise = totalCgstPaise + totalSgstPaise;
  const grandTotalPaise = taxableSubtotalPaise + grandTaxPaise;
  const hsnSummary = Array.from(hsnMap.values()).sort((a, b) =>
    a.hsnCode.localeCompare(b.hsnCode)
  );

  return {
    taxableSubtotalPaise,
    totalCgstPaise,
    totalSgstPaise,
    grandTaxPaise,
    grandTotalPaise,
    hsnSummary,
    taxLines,
  };
}
