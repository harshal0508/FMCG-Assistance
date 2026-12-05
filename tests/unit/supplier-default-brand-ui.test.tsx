import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}));

vi.mock('@/lib/i18n/context', () => ({
  useTranslation: () => ({
    language: 'en',
    setLanguage: vi.fn(),
    t: (k: string) => k,
  }),
}));

import InwardImportWizard from '@/components/distributor/inward-import-wizard';
import {
  SupplierDefaultBrandSelector,
  NeedsReviewRulesPrompt,
} from '@/components/distributor/supplier-default-brand-selector';

describe('Supplier Default Brand Choices & Import Dropdown UI (SSR)', () => {
  it('Import page supplier dropdown starts on "Select supplier" with nothing preselected', () => {
    const html = renderToStaticMarkup(
      <InwardImportWizard
        initialSuppliers={[
          {
            id: 'sup_1',
            name: 'Synthetic Orion Depot',
            templateKey: 'LAYOUT_A_EXPLICIT',
            defaultBrandId: 'brand_1',
            multiBrand: false,
            isMultiBrand: false,
            hasNeedsReviewRules: false,
          },
          {
            id: 'sup_2',
            name: 'Synthetic Zenith Supply',
            templateKey: 'LAYOUT_B_EMBEDDED',
            defaultBrandId: null,
            multiBrand: false,
            isMultiBrand: false,
            hasNeedsReviewRules: false,
          },
        ]}
        initialBrands={[{ id: 'brand_1', name: 'Orion', hindi_name: null }]}
      />
    );

    // First empty option must be "Select supplier" and selected, while supplier options must NOT be selected
    expect(html).toContain('<option value="" selected="">Select supplier</option>');
    expect(html).not.toMatch(/<option value="sup_1"[^>]*selected/);
    expect(html).not.toMatch(/<option value="sup_2"[^>]*selected/);
  });

  it('SupplierDefaultBrandSelector renders all 4 choices, live "Brand: <name>" preview, and Reset prompt', () => {
    const htmlEn = renderToStaticMarkup(
      <SupplierDefaultBrandSelector
        isHi={false}
        supplierName="Synthetic Aurora"
        brands={[{ id: 'b1', name: 'Aurora', hindi_name: null }]}
        mode="SAME_AS_SUPPLIER"
        onModeChange={vi.fn()}
        sameAsSupplierName="Synthetic Aurora"
        onSameAsSupplierNameChange={vi.fn()}
        existingBrandId=""
        onExistingBrandIdChange={vi.fn()}
        newBrandName=""
        onNewBrandNameChange={vi.fn()}
      />
    );
    expect(htmlEn).toContain('Same as supplier');
    expect(htmlEn).toContain('Choose existing brand');
    expect(htmlEn).toContain('Create new brand');
    expect(htmlEn).toContain('This supplier sells several brands');
    expect(htmlEn).toContain('Brand: Synthetic Aurora');

    const promptHtml = renderToStaticMarkup(
      <NeedsReviewRulesPrompt
        isHi={false}
        supplierName="Synthetic Aurora"
        rules={[
          {
            id: 'r1',
            prefix: 'ORN',
            brandOverrideId: 'b2',
            brandOverrideName: 'Orion',
            subgroupName: null,
          },
        ]}
        onResetAll={vi.fn()}
        onKeep={vi.fn()}
        onReviewIndividually={vi.fn()}
      />
    );
    expect(promptHtml).toContain('These old rules point to other brands: ORN -&gt; Orion. Reset them?');
    expect(promptHtml).toContain('Reset all');
    expect(promptHtml).toContain('Keep');
    expect(promptHtml).toContain('Review individually');
  });
});
