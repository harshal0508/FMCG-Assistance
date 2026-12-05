import { Suspense } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Role } from '@prisma/client';
import { SESSION_COOKIE_NAME, validateServerSession } from '@/lib/services/session';
import InwardInvoiceDetail from '@/components/distributor/inward-invoice-detail';

export const dynamic = 'force-dynamic';

export default async function DistributorInwardInvoiceDetailPage({
  params,
}: {
  params: { id: string };
}) {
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

  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-500">Loading...</div>}>
      <InwardInvoiceDetail invoiceId={params.id} />
    </Suspense>
  );
}
