import 'dotenv/config';

/**
 * Sends a notification embed to Discord using a webhook.
 * @param {string} webhookUrl Webhook URL
 * @param {object} embed Embed object
 * @returns {Promise<boolean>}
 */
export async function sendWebhookNotification(webhookUrl, embed) {
  if (!webhookUrl) return false;
  try {
    const payload = { embeds: [embed] };
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return res.ok;
  } catch (err) {
    console.error('[Discord Service] Webhook notification failed:', err.message);
    return false;
  }
}

/**
 * Sends a screening question to a Discord channel using Q&A bot token.
 * Renders interactive buttons for choice questions.
 * @param {string} botToken Discord Bot Token
 * @param {string} channelId Discord Channel ID
 * @param {string} interactionId QAInteraction ID
 * @param {object} job { title, company, url }
 * @param {string} question The screening question text
 * @param {string[]} options Choice options (if any)
 * @returns {Promise<string|null>} Message ID if successful
 */
export async function sendDiscordQuestion(botToken, channelId, interactionId, job, question, options = []) {
  if (!botToken || !channelId) {
    console.warn('[Discord Service] Bot Token or Channel ID missing. Cannot send Q&A.');
    return null;
  }

  const url = `https://discord.com/api/v10/channels/${channelId}/messages`;
  
  // Format options as buttons (max 5 buttons per action row)
  const components = [];
  
  // If options are provided, render them as buttons
  if (options && options.length > 0 && options.length <= 5) {
    const buttons = options.map((opt, idx) => ({
      type: 2, // BUTTON
      style: idx === 0 ? 1 : 2, // PRIMARY for first, SECONDARY for rest
      label: opt.slice(0, 80), // limit label size
      custom_id: `qa_btn:${interactionId}:${opt}`
    }));
    
    components.push({
      type: 1, // ACTION_ROW
      components: buttons
    });
  } else {
    // Render a default help notice button
    components.push({
      type: 1, // ACTION_ROW
      components: [
        {
          type: 2,
          style: 2, // SECONDARY
          label: "Reply to this message with text",
          custom_id: `qa_text:${interactionId}`,
          disabled: true
        }
      ]
    });
  }

  const embed = {
    title: '❓ Screening Question Blocked',
    description: `The automachine needs your input to complete an application.`,
    color: 0xf59e0b, // Amber color
    fields: [
      { name: 'Job Title', value: job.title || 'N/A', inline: true },
      { name: 'Company', value: job.company || 'N/A', inline: true },
      { name: 'Question', value: question, inline: false }
    ],
    footer: { text: `Stealth Job Automachine • ID: ${interactionId}` },
    timestamp: new Date().toISOString()
  };

  if (job.url) {
    embed.url = job.url;
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        embeds: [embed],
        components: components
      })
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(`Discord API error: ${data.message || res.statusText}`);
    }

    return data.id; // Returns message ID
  } catch (err) {
    console.error('[Discord Service] Failed to send question to Discord:', err.message);
    return null;
  }
}

/**
 * Sends a job link with Applied and Reject buttons using the Discord Bot REST API.
 * @param {string} botToken Discord Bot Token
 * @param {string} channelId Discord Channel ID
 * @param {object} job The job object containing id, title, company, url
 * @returns {Promise<boolean>} True if successful
 */
export async function sendDiscordJobLink(botToken, channelId, job) {
  if (!botToken || !channelId || !job.url || !job.id) return false;
  
  const url = `https://discord.com/api/v10/channels/${channelId}/messages`;
  
  const components = [{
    type: 1,
    components: [
      {
        type: 2,
        style: 3, // SUCCESS
        label: "✅ Applied",
        custom_id: `job_btn:applied:${job.id}`
      },
      {
        type: 2,
        style: 4, // DANGER
        label: "❌ Not Interested",
        custom_id: `job_btn:reject:${job.id}`
      }
    ]
  }];

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        content: `**${job.title}** at ${job.company}\n<${job.url}>`,
        components: components
      })
    });
    return res.ok;
  } catch (err) {
    console.error('[Discord Service] Failed to send job link:', err.message);
    return false;
  }
}

/**
 * Sends the "Jobs of the Day" digest banner and interactive links to Discord.
 * @param {string} botToken Discord Bot Token
 * @param {string} channelId Discord Channel ID
 * @param {string} webhookUrl Discord Webhook URL
 * @param {Array} jobs List of job objects from database
 * @returns {Promise<number>} Count of links sent
 */
export async function sendJobsOfTheDay(botToken, channelId, webhookUrl, jobs) {
  if (!jobs || jobs.length === 0) {
    console.log('[Discord Service] No jobs to send for Jobs of the Day.');
    return 0;
  }

  const dateStr = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  const headerText = `🌅 **Jobs of the Day — ${dateStr}**\nHere are today's top ${jobs.length} curated job opportunities matching your role:`;

  // Send header via Discord Bot API or Webhook
  if (botToken && channelId) {
    try {
      const url = `https://discord.com/api/v10/channels/${channelId}/messages`;
      await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bot ${botToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          embeds: [{
            title: `🌅 Jobs of the Day — ${dateStr}`,
            description: `Found **${jobs.length}** fresh relevant openings today. Click below to apply or mark status!`,
            color: 0xf59e0b, // Amber / Warm sun color
            timestamp: new Date().toISOString()
          }]
        })
      });
    } catch (err) {
      console.error('[Discord Service] Failed to send Jobs of the Day header via bot:', err.message);
    }
  } else if (webhookUrl) {
    await sendWebhookNotification(webhookUrl, {
      title: `🌅 Jobs of the Day — ${dateStr}`,
      description: `Found **${jobs.length}** fresh relevant openings today.`,
      color: 0xf59e0b,
      timestamp: new Date().toISOString()
    });
  }

  let sentCount = 0;

  if (botToken && channelId) {
    for (const job of jobs) {
      if (!job.url || !job.id) continue;
      const ok = await sendDiscordJobLink(botToken, channelId, job);
      if (ok) sentCount++;
      await new Promise((r) => setTimeout(r, 1000)); // Rate limit pause
    }
  } else if (webhookUrl) {
    let content = `**${headerText}**\n\n`;
    for (const job of jobs) {
      if (!job.url) continue;
      const line = `- **${job.title}** at ${job.company} (${job.location || 'Remote'}): <${job.url}>\n`;
      if (content.length + line.length > 1900) {
        await sendWebhookNotification(webhookUrl, { description: content, color: 0xf59e0b });
        content = '';
      }
      content += line;
      sentCount++;
    }
    if (content.trim()) {
      await sendWebhookNotification(webhookUrl, { description: content, color: 0xf59e0b });
    }
  }

  return sentCount;
}

