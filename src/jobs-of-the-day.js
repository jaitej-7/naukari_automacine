import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-extra';
import stealthPlugin from 'puppeteer-extra-plugin-stealth';
import { prisma } from './utils/db.js';
import { isLoggedIn, attemptCredentialLogin, waitForManualLogin } from './services/auth.js';
import { scrapeJobs } from './services/scraper.js';
import { sendJobsOfTheDay } from './services/discord.js';

chromium.use(stealthPlugin());
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const profileDir = path.join(rootDir, 'browser-profile');
const reportsDir = path.join(rootDir, 'reports');
const jobResumeDir = path.join(rootDir, 'job-resumes');

function makeJobKey(job) {
  if (job.url) {
    try {
      const u = new URL(job.url);
      return `${u.origin}${u.pathname}`.toLowerCase();
    } catch (e) {}
  }
  return `${job.title}|${job.company}|${job.location}`.toLowerCase().replace(/[^a-z0-9|]/g, '');
}

function jobSerial(number) {
  return `JOB-${String(number).padStart(4, '0')}`;
}

async function ensureDirs() {
  await fs.mkdir(reportsDir, { recursive: true });
  await fs.mkdir(profileDir, { recursive: true });
  await fs.mkdir(jobResumeDir, { recursive: true });
}

async function readConfig() {
  const c = await prisma.configuration.findUnique({ where: { id: 1 } });
  if (!c) {
    throw new Error('Configuration not found in database.');
  }

  const searches = (JSON.parse(c.searches || '[]').length > 0)
    ? JSON.parse(c.searches || '[]')
    : (JSON.parse(c.includeKeywords || '[]').length > 0
        ? [{ keywords: JSON.parse(c.includeKeywords || '[]').join(' '), location: 'India' }]
        : [{ keywords: 'Developer', location: 'India' }]);

  // For Jobs of the Day, target fresh listings posted within 1-2 days
  const updatedSearches = searches.map(s => ({
    ...s,
    maxAgeDays: s.maxAgeDays || 2
  }));

  return {
    jobs: {
      searches: updatedSearches,
      maxResultsPerSearch: c.maxResultsPerSearch || 25,
      includeKeywords: JSON.parse(c.includeKeywords || '[]'),
      excludeKeywords: JSON.parse(c.excludeKeywords || '[]'),
      minRelevanceScore: c.minRelevanceScore ?? 0
    },
    applications: {
      defaultStatus: c.defaultStatus || 'Not Applied'
    },
    browser: {
      headless: c.headless,
      slowMoMs: c.slowMoMs || 0,
      manualLoginTimeoutMs: c.manualLoginTimeoutMs || 300000
    },
    discord: {
      webhookUrl: process.env.DISCORD_WEBHOOK_URL || c.discordWebhookUrl,
      botToken: process.env.DISCORD_BOT_TOKEN || c.discordBotToken,
      qaChannelId: process.env.DISCORD_QA_CHANNEL_ID || c.discordQaChannelId
    },
    credentials: {
      email: c.naukriEmail,
      encryptedPassword: c.naukriPassword
    }
  };
}

async function mergeIntoTracker(scrapedJobs, config, log) {
  const existingRows = await prisma.job.findMany();
  const byKey = new Map(existingRows.map((row) => [row.jobKey, row]));
  const maxNumber = existingRows.reduce((max, row) => {
    const match = String(row.serialNumber || '').match(/(\d+)/);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);

  let nextNumber = maxNumber + 1;
  const savedJobs = [];

  for (const job of scrapedJobs) {
    const jobKey = makeJobKey(job);
    const existing = byKey.get(jobKey);

    if (existing) {
      const updated = await prisma.job.update({
        where: { id: existing.id },
        data: {
          lastSeenAt: new Date().toISOString(),
          relevanceScore: job.relevanceScore,
          searchKeywords: job.searchKeywords || existing.searchKeywords
        }
      });
      savedJobs.push(updated);
      continue;
    }

    const row = {
      serialNumber: jobSerial(nextNumber++),
      status: config.applications?.defaultStatus || 'Not Applied',
      appliedBy: '',
      appliedAt: '',
      resumeStatus: 'Needs Resume',
      resumeFile: '',
      matchDecision: job.relevanceScore >= 4 ? 'Strong Match' : 'Review',
      relevanceScore: job.relevanceScore || 0,
      title: job.title || '',
      company: job.company || '',
      location: job.location || '',
      experience: job.experience || '',
      salary: job.salary || '',
      url: job.url || '',
      searchKeywords: job.searchKeywords || '',
      capturedAt: job.capturedAt || new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      jobKey,
      description: job.description || '',
      posted: job.postedText || '',
      notes: ''
    };

    const created = await prisma.job.create({ data: row });
    byKey.set(jobKey, created);
    savedJobs.push(created);
  }

  log.actions.push(`Merged ${savedJobs.length} jobs for Jobs of the Day.`);
  return savedJobs;
}

export async function runJobsOfTheDay() {
  await ensureDirs();
  const config = await readConfig();
  console.log('🌅 Starting "Jobs of the Day" fetch process...');

  const log = {
    startedAt: new Date().toISOString(),
    actions: [],
    warnings: []
  };

  let headless = Boolean(config.browser?.headless);
  if (process.argv.includes('--headless')) {
    headless = true;
  } else if (process.argv.includes('--headful')) {
    headless = false;
  }

  let defaultUserAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.7778.96 Safari/537.36';
  if (headless) {
    try {
      const tempBrowser = await chromium.launch({ headless: true });
      const tempPage = await tempBrowser.newPage();
      const ua = await tempPage.evaluate(() => navigator.userAgent);
      await tempBrowser.close();
      defaultUserAgent = ua.replace('HeadlessChrome/', 'Chrome/');
    } catch (e) {
      console.error('Failed to get dynamic user-agent:', e.message);
    }
  }

  const launchOptions = {
    headless,
    channel: 'chrome',
    slowMo: config.browser?.slowMoMs ?? 0,
    viewport: { width: 1366, height: 900 },
    args: ['--disable-blink-features=AutomationControlled', '--no-sandbox', '--disable-setuid-sandbox']
  };

  if (headless) {
    launchOptions.userAgent = defaultUserAgent;
  }

  let context;
  let page;
  let browser;

  if (process.env.NAUKRI_COOKIES) {
    console.log('[HF] Using injected cookies from Hugging Face secret');
    browser = await chromium.launch(launchOptions);
    let parsedCookies = JSON.parse(process.env.NAUKRI_COOKIES);
    if (Array.isArray(parsedCookies)) {
      parsedCookies = parsedCookies.map(c => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        expires: c.expirationDate || c.expires || -1,
        httpOnly: c.httpOnly,
        secure: c.secure,
        sameSite: ['no_restriction', 'unspecified'].includes(c.sameSite) ? 'None' : (c.sameSite || 'Lax')
      }));
    }
    let storageState = Array.isArray(parsedCookies) ? { cookies: parsedCookies } : parsedCookies;
    context = await browser.newContext({ storageState });
    page = await context.newPage();
  } else {
    try {
      context = await chromium.launchPersistentContext(profileDir, launchOptions);
    } catch (launchErr) {
      console.log(`[Browser Notice] Could not open primary profileDir (${launchErr.message}), using fallback profile directory...`);
      const fallbackProfileDir = path.join(rootDir, 'tmp-profile');
      await fs.mkdir(fallbackProfileDir, { recursive: true });
      context = await chromium.launchPersistentContext(fallbackProfileDir, launchOptions);
    }
    page = context.pages()[0] || await context.newPage();
  }

  try {
    let loggedIn = false;
    try {
      loggedIn = await isLoggedIn(page);
      if (!loggedIn) {
        loggedIn = await attemptCredentialLogin(page, log, config);
      }
    } catch (authErr) {
      console.log(`[Auth Notice] Profile login check notice: ${authErr.message}`);
      console.log('Proceeding to search public job listings directly...');
    }

    console.log('🔍 Searching internet for top daily jobs relevant to your role...');
    const scrapedJobs = await scrapeJobs(page, config, log);
    console.log(`Fetched ${scrapedJobs.length} potential listings.`);

    const trackedJobs = await mergeIntoTracker(scrapedJobs, config, log);

    // Pick top relevant fresh jobs (max 10-15 top listings for daily digest)
    const topDailyJobs = trackedJobs
      .filter(j => j.url && j.status !== 'Not Interested')
      .sort((a, b) => b.relevanceScore - a.relevanceScore)
      .slice(0, 15);

    console.log(`📡 Sending top ${topDailyJobs.length} "Jobs of the Day" links to Discord...`);
    const sentCount = await sendJobsOfTheDay(
      config.discord.botToken,
      config.discord.qaChannelId,
      config.discord.webhookUrl,
      topDailyJobs
    );

    log.finishedAt = new Date().toISOString();
    log.jobCount = topDailyJobs.length;

    await prisma.runLog.create({
      data: {
        startedAt: log.startedAt,
        finishedAt: log.finishedAt,
        jobCount: topDailyJobs.length,
        trackerCount: trackedJobs.length,
        actions: JSON.stringify([...log.actions, `Sent ${sentCount} links to Discord.`]),
        warnings: JSON.stringify(log.warnings || [])
      }
    });

    console.log(`✅ "Jobs of the Day" completed successfully! ${sentCount} links posted to Discord.`);
  } finally {
    await context.close();
    if (browser) await browser.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runJobsOfTheDay().catch((err) => {
    console.error('❌ "Jobs of the Day" failed:', err.message);
    process.exit(1);
  });
}
