import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

interface HeaderEntry {
  key: string;
  value: string;
}

interface HeaderRule {
  source: string;
  headers: HeaderEntry[];
}

interface VercelConfig {
  outputDirectory: string;
  headers: HeaderRule[];
}

function getHeader(rule: HeaderRule, key: string): string | undefined {
  return rule.headers.find((h) => h.key.toLowerCase() === key.toLowerCase())?.value;
}

function main() {
  const root = process.cwd();
  const vercelPath = path.join(root, 'vercel.json');
  assert.equal(fs.existsSync(vercelPath), true, 'vercel.json must exist');

  const config = JSON.parse(fs.readFileSync(vercelPath, 'utf-8')) as VercelConfig;
  assert.equal(config.outputDirectory, 'dist', 'outputDirectory must be "dist"');

  const cardRule = config.headers.find((r) => r.source === '/.well-known/agent-card.json');
  assert.ok(cardRule, 'Missing header rule for /.well-known/agent-card.json');
  assert.equal(getHeader(cardRule, 'Access-Control-Allow-Origin'), '*');
  assert.ok(
    getHeader(cardRule, 'Content-Type')?.includes('application/json'),
    'agent-card.json Content-Type must include application/json'
  );

  const runtimeRule = config.headers.find((r) => r.source === '/runtime.js');
  assert.ok(runtimeRule, 'Missing header rule for /runtime.js');
  assert.equal(getHeader(runtimeRule, 'Access-Control-Allow-Origin'), '*');
  assert.ok(
    getHeader(runtimeRule, 'Content-Type')?.includes('application/javascript'),
    'runtime.js Content-Type must include application/javascript'
  );

  const distCardPath = path.join(root, 'dist', '.well-known', 'agent-card.json');
  const distRuntimePath = path.join(root, 'dist', 'runtime.js');
  assert.equal(fs.existsSync(distCardPath), true, 'dist/.well-known/agent-card.json must exist');
  assert.equal(fs.existsSync(distRuntimePath), true, 'dist/runtime.js must exist');

  const card = JSON.parse(fs.readFileSync(distCardPath, 'utf-8'));
  const expectedActions = [
    'calculate_offer_totals',
    'verify_offer_version',
    'check_settlement_boundary',
    'redact_pii_popia',
    'verify_audit_chain',
  ];
  const declaredActions = (card.actions || []).map((a: { name: string }) => a.name);
  assert.deepEqual(declaredActions, expectedActions, 'Manifest actions must match exported runtime handlers');

  const runtimeStat = fs.statSync(distRuntimePath);
  assert.ok(runtimeStat.size > 0, 'dist/runtime.js must be non-empty');

  console.log('[PASS] vercel.json serves dist/ with CORS "*" and proper Content-Type headers');
  console.log(`[PASS] dist/.well-known/agent-card.json valid (${declaredActions.length} actions)`);
  console.log(`[PASS] dist/runtime.js present (${runtimeStat.size} bytes)`);
}

main();
