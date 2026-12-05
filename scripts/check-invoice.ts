#!/usr/bin/env tsx
/**
 * Hidden Developer Readiness Check Script:
 *   npm run check:invoice -- <path-to-pdf-or-xlsx-or-csv> [--diagnose]
 *
 * Strictly read-only, in-memory, never prints descriptions, rates, item codes,
 * or header/footer text, and refuses in production builds.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  assertNonProductionEnvironment,
  formatRedactedInspectionOutput,
  inspectInvoiceBufferRedacted,
} from '../lib/services/supplier-invoice/invoice-check-cli';

async function main() {
  try {
    assertNonProductionEnvironment();
  } catch (err: any) {
    console.error(err?.message || 'Refused in production.');
    process.exit(1);
  }

  const args = process.argv.slice(2);
  const diagnose = args.includes('--diagnose');
  const targetArg = args.find((a) => !a.startsWith('--'));
  if (!targetArg) {
    console.error('Usage: npm run check:invoice -- <file-path> [--diagnose]');
    process.exit(1);
  }

  const absPath = path.resolve(process.cwd(), targetArg);
  if (!fs.existsSync(absPath)) {
    console.error('File does not exist at the supplied path.');
    process.exit(1);
  }

  const buffer = fs.readFileSync(absPath);
  const result = await inspectInvoiceBufferRedacted({
    buffer,
    fileName: path.basename(absPath),
  });

  console.log(formatRedactedInspectionOutput(result, { diagnose }));
}

main().catch((err: any) => {
  console.error(`Check failed: ${err?.message || 'Unknown parse error'}`);
  process.exit(1);
});
