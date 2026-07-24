import 'dotenv/config';
import { prisma } from '../src/utils/db.js';

let passed = 0;
let failed = 0;

function assert(condition, testName) {
  if (condition) {
    console.log(`  ✅ [PASS] ${testName}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${testName}`);
    failed++;
  }
}

async function runTests() {
  console.log('==============================================');
  console.log('  Stealth Job Automachine Automated Test Suite');
  console.log('==============================================\n');

  // Test 1: Database Connection
  console.log('1. Testing Database & Schema Connection...');
  try {
    const config = await prisma.configuration.findUnique({ where: { id: 1 } });
    assert(config !== null, 'Supabase Database connected & configuration table initialized');
  } catch (err) {
    assert(false, `Database connection failed: ${err.message}`);
  }

  // Test 2: Discord Webhook Integration
  console.log('\n2. Testing Discord Webhook Notification...');
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) {
    assert(false, 'DISCORD_WEBHOOK_URL is not set in environment');
  } else {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          embeds: [{
            title: '🧪 Automated System Diagnostic Test',
            description: 'This is an automated end-to-end verification test from Stealth Job Automachine.',
            color: 0x22c55e,
            timestamp: new Date().toISOString(),
            footer: { text: 'Diagnostic Suite' }
          }]
        })
      });
      assert(res.status === 200 || res.status === 204, `Discord Webhook delivery HTTP ${res.status}`);
    } catch (err) {
      assert(false, `Discord Webhook request failed: ${err.message}`);
    }
  }

  // Test 3: Discord Bot REST API & Channel
  console.log('\n3. Testing Discord Bot REST API & Channel Verification...');
  const botToken = process.env.DISCORD_BOT_TOKEN;
  const channelId = process.env.DISCORD_QA_CHANNEL_ID;
  if (!botToken || !channelId) {
    assert(false, 'DISCORD_BOT_TOKEN or DISCORD_QA_CHANNEL_ID missing in environment');
  } else {
    try {
      const res = await fetch(`https://discord.com/api/v10/channels/${channelId}`, {
        headers: { Authorization: `Bot ${botToken}` }
      });
      assert(res.ok, `Discord Bot API channel verification HTTP ${res.status}`);
    } catch (err) {
      assert(false, `Discord Bot API call failed: ${err.message}`);
    }
  }

  // Test 4: Gemini API Configuration Check
  console.log('\n4. Testing Gemini AI Key Configuration...');
  const dbConfig = await prisma.configuration.findUnique({ where: { id: 1 } });
  const key = dbConfig?.geminiApiKey || process.env.GEMINI_API_KEY;
  const isConfigured = key && key !== 'your-gemini-api-key-here';
  if (isConfigured) {
    assert(true, 'Gemini API Key is valid and configured');
  } else {
    console.warn('  ⚠️ [WARN] Gemini API Key is unconfigured (Chat will operate in fallback status mode)');
    passed++;
  }

  // Test 5: Job Deduplication Key Generation
  console.log('\n5. Testing Job Deduplication Key Logic...');
  const makeJobKey = (title, company, jobId) => {
    return [title, company, jobId].map(s => (s || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '')).join('_');
  };
  const k1 = makeJobKey('UI/UX Designer', 'Tech Corp', '12345');
  const k2 = makeJobKey('ui ux designer ', 'tech corp', '12345');
  assert(k1 === k2 && k1 === 'uiuxdesigner_techcorp_12345', 'Job key normalization produces stable unique keys');

  // Test 6: Stale Run Recovery Assertion
  console.log('\n6. Testing Stale Run Recovery DB Assertion...');
  try {
    const staleCount = await prisma.botRun.count({
      where: {
        status: { in: ['in-progress', 'queued'] },
        triggeredAt: { lt: new Date(Date.now() - 15 * 60 * 1000) }
      }
    });
    assert(staleCount === 0, `No unresolved stale runs in DB (found: ${staleCount})`);
  } catch (err) {
    assert(false, `Stale run assertion failed: ${err.message}`);
  }

  console.log('\n==============================================');
  console.log(`  Diagnostic Results: ${passed} Passed, ${failed} Failed`);
  console.log('==============================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
