// Suppress Next.js bug in 14.2.35 trying to query registry for missing cross-platform SWC binaries
process.env.NEXT_IGNORE_INCORRECT_LOCKFILE = '1';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Ensure retailer portal has minimal bundle
  experimental: {
    optimizePackageImports: ['lucide-react', 'date-fns'],
    serverComponentsExternalPackages: ['pdfjs-dist', 'exceljs'],
    outputFileTracingIncludes: {
      '/api/distributor/supplier-invoices/**': [
        './node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
      ],
    },
  },
};

module.exports = nextConfig;
