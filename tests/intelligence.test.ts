import 'dotenv/config';
import assert from 'node:assert/strict';
import test from 'node:test';
import { confidenceForFinding, buildScanComparison, evaluateBaselineDeviation, buildDailyPriorityList } from '../src/lib/scanner/intelligence';
import { issueFingerprint, type Finding } from '../src/lib/scanner/types';
import { validateAiAnalysis } from '../src/lib/ai/index';

const ctx: any = { startUrl: 'https://example.com', normalizedUrl: 'https://example.com', settings: {} };

const finding = (over: Partial<Finding>): Finding => ({ key: 'k', category: 'security', label: 'L', status: 'FAIL', severity: 'HIGH', message: 'm', ...over });

test('confidence: clear infrastructure failure is high confidence', () => {
  const c = confidenceForFinding(finding({ key: 'availability.homepage', category: 'availability', severity: 'CRITICAL', message: 'Homepage returned 500', details: { status: 500 } }), ctx);
  assert.ok(c.score >= 70);
  assert.equal(c.reviewStatus, 'CONFIRMED');
});

test('confidence: timeout/challenge is downgraded to review', () => {
  const c = confidenceForFinding(finding({ key: 'links.broken', category: 'links', severity: 'MEDIUM', message: 'Timeout fetching link', details: { error: 'timeout' } }), ctx);
  assert.ok(c.score < 70);
  assert.equal(c.reviewStatus, 'NEEDS_REVIEW');
});

test('comparison: detects new, resolved, recurring, worsened, improved', () => {
  const prev = {
    id: 'scan_prev', createdAt: new Date('2026-01-01T00:00:00Z'), finishedAt: new Date('2026-01-01T00:00:00Z'), performanceScore: 80,
    checks: [
      { key: 'a', status: 'FAIL' as const, severity: 'HIGH' as const },
      { key: 'b', status: 'FAIL' as const, severity: 'LOW' as const },
      { key: 'c', status: 'WARN' as const, severity: 'MEDIUM' as const },
    ],
  };
  const findings: Finding[] = [
    finding({ key: 'a', status: 'FAIL', severity: 'CRITICAL' }), // worsened
    finding({ key: 'b', status: 'FAIL', severity: 'LOW' }), // recurring same
    finding({ key: 'd', status: 'WARN', severity: 'MEDIUM' }), // new
  ];
  const cmp = buildScanComparison({ previous: prev, findings, currentPerformanceScore: 65 });
  assert.deepEqual(cmp.newIssues, ['d']);
  assert.deepEqual(cmp.resolvedIssues, ['c']);
  assert.ok(cmp.recurringIssues.includes('a'));
  assert.ok(cmp.recurringIssues.includes('b'));
  assert.ok(cmp.worsenedIssues.some((w) => w.key === 'a' && w.to === 'CRITICAL'));
  assert.equal(cmp.performance.degraded, true);
});

test('dedupe: fingerprint stable for same issue key/url normalization', () => {
  const a = issueFingerprint('security.headers', 'https://Example.com/path/?q=1#x');
  const b = issueFingerprint('security.headers', 'https://example.com/path');
  assert.equal(a, b);
  assert.notEqual(a, issueFingerprint('security.headers', 'https://example.com/other'));
});

test('baseline deviation: flags abnormal response/performance drops', () => {
  const baseline = { responseTimeMs: { avg: 1000 }, performanceScore: { avg: 90 }, healthScore: { avg: 95 } };
  const res = evaluateBaselineDeviation(baseline, { responseTimeMs: 2000, performanceScore: 70, healthScore: 75 });
  assert.equal(res.abnormal, true);
  assert.ok(res.deviations.length >= 2);
  const ok = evaluateBaselineDeviation(baseline, { responseTimeMs: 1100, performanceScore: 88, healthScore: 92 });
  assert.equal(ok.abnormal, false);
});

test('AI validation: drops unknown keys and flags fix claims', () => {
  const findings: Finding[] = [finding({ key: 'real.issue', severity: 'HIGH', status: 'FAIL' })];
  const validation = validateAiAnalysis({
    summary: 'We fixed all issues and applied patches.',
    recommendations: { 'real.issue': { recommendation: 'ok' }, 'hallucinated.issue': { recommendation: 'bad' } },
    topPriorities: [{ checkKey: 'real.issue', title: 't', reason: 'r' }, { checkKey: 'fake', title: 't', reason: 'r' }],
  }, findings);
  assert.equal(validation.ok, false);
  assert.ok(validation.warnings.some((w) => w.includes('hallucinated.issue') || w.includes('unknown')));
  assert.ok(validation.warnings.some((w) => w.toLowerCase().includes('fix-claim')));
});

test('priority: ranks critical/down/recurring higher', () => {
  const list = buildDailyPriorityList([
    { id: '1', title: 'Low', severity: 'LOW', status: 'OPEN', confidenceScore: 90, occurrenceCount: 1, website: { name: 'A', clientName: 'C', status: 'HEALTHY' }, category: 'seo', lastSeenAt: new Date() },
    { id: '2', title: 'Crit', severity: 'CRITICAL', status: 'OPEN', confidenceScore: 95, occurrenceCount: 5, website: { name: 'B', clientName: 'C', status: 'DOWN' }, category: 'availability', lastSeenAt: new Date() },
  ] as any);
  assert.equal(list[0].id, '2');
  assert.ok(list[0].priorityScore > list[1].priorityScore);
});
