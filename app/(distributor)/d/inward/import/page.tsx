import { Suspense } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Role } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { SESSION_COOKIE_NAME, validateServerSession } from '@/lib/services/session';
import InwardImportWizard from '@/components/distributor/inward-import-wizard';

export const dynamic = 'force-dynamic';

export default async function DistributorInwardImportPage() {
  const cookieStore = cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await validateServerSession(token) : null;

  if (!session) {
    redirect('/d/login');
  }

  const role = session.user.memberships?.[0]?.role;
  if (role !== Role.OWNER) {
    return (
      <div className="max-w-xl mx-auto mt-10 p-6 bg-white rounded-2xl border border-red-200 text-red-700 text-sm font-semibold text-center">
        Owner access only.
      </div>
    );
  }

  // Bug A4 fix: pre-load active suppliers on SSR when session is unlocked
  // (client also fetches with explicit 423 PIN-unlock recovery if session expires).
  const [initialSuppliers, initialBrands] = session.isUnlocked
    ? await Promise.all([
        prisma.supplier.findMany({
          where: { tenant_id: session.tenantId, is_active: true },
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            template_key: true,
            default_brand_id: true,
            multi_brand: true,
            is_multi_brand: true,
            prefix_rules: {
              where: { needs_review: true },
              select: { id: true },
            },
            layout_versions: {
              orderBy: { version_number: 'desc' },
              select: { id: true, version_number: true, base_template_key: true },
            },
          },
        }),
        prisma.brand.findMany({
          where: { tenant_id: session.tenantId, is_active: true },
          orderBy: { name: 'asc' },
          select: { id: true, name: true, hindi_name: true },
        }),
      ])
    : [[], []];

  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-500">Loading...</div>}>
      <InwardImportWizard
        initialSuppliers={initialSuppliers.map((s) => ({
          id: s.id,
          name: s.name,
          templateKey: s.template_key,
          defaultBrandId: s.default_brand_id,
          multiBrand: Boolean(s.multi_brand),
          isMultiBrand: Boolean(s.is_multi_brand || s.multi_brand),
          hasNeedsReviewRules: s.prefix_rules.length > 0,
          layoutVersions: s.layout_versions.map((lv) => ({
            id: lv.id,
            versionNumber: lv.version_number,
            baseTemplateKey: lv.base_template_key,
          })),
        }))}
        initialBrands={initialBrands}
      />
    </Suspense>
  );
}
