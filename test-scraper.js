import { chromium } from 'playwright-extra';
import stealthPlugin from 'puppeteer-extra-plugin-stealth';
import { scrapeJobs } from './src/services/scraper.js';

chromium.use(stealthPlugin());

async function run() {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();
  
  const config = {
    jobs: {
      maxResultsPerSearch: 20,
      searches: [{ keywords: "UI UX Designer", location: "Bengaluru", maxAgeDays: 1 }]
    }
  };
  
  const log = { actions: [], warnings: [] };
  const jobs = await scrapeJobs(page, config, log);
  console.log("Jobs found:", jobs.length);
  if (jobs.length > 0) {
    console.log("First job:", jobs[0].title);
  } else {
    console.log("No jobs found!");
  }
  console.log("Logs:", JSON.stringify(log, null, 2));
  await browser.close();
}
run();
