import { Client, GatewayIntentBits, Partials } from 'discord.js';
import { prisma } from './utils/db.js';
import { spawn } from 'child_process';
import { chatWithBot } from './services/gemini.js';

/**
 * Initializes and starts the Discord bot listener.
 * Listens for button clicks and message replies to resolve Q&A interactions.
 * @param {string} botToken Discord Bot Token
 * @returns {Client|null} Discord client instance
 */
export function startDiscordBot(botToken) {
  if (!botToken) {
    console.warn('[Discord Bot] No bot token configured. Discord Q&A client will not start.');
    return null;
  }

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent
    ],
    partials: [Partials.Channel, Partials.Message]
  });

  client.once('ready', () => {
    console.log(`[Discord Bot] Logged in as ${client.user.tag}! Listening to Q&A events...`);
  });

  // Handle button clicks
  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isButton()) return;

    if (process.env.DISCORD_OWNER_ID && interaction.user.id !== process.env.DISCORD_OWNER_ID) {
      return interaction.reply({ content: '❌ Unauthorized.', ephemeral: true });
    }

    const customId = interaction.customId;
    
    if (customId.startsWith('job_btn:')) {
      await interaction.deferUpdate().catch(() => {});
      const parts = customId.split(':');
      if (parts.length < 3) return;
      const action = parts[1]; // 'applied' or 'reject'
      const jobId = parts[2];
      
      try {
        const job = await prisma.job.findUnique({ where: { id: jobId } });
        if (!job) return interaction.editReply({ content: '❌ Job not found in database.', components: [] });
        
        let newStatus = action === 'applied' ? 'Applied' : 'Not Interested';
        let appliedBy = action === 'applied' ? 'Manual' : '';
        let appliedAt = action === 'applied' ? new Date().toISOString() : null;
        
        await prisma.job.update({
          where: { id: jobId },
          data: { status: newStatus, appliedBy, appliedAt }
        });

        await interaction.editReply({
          content: `✅ Marked as **${newStatus}** by ${interaction.user.username}\n~~<${job.url}>~~`,
          components: []
        });
        console.log(`[Discord Bot] Job ${jobId} marked as ${newStatus} via button.`);
      } catch (err) {
        console.error('[Discord Bot] Job action failed:', err.message);
      }
      return;
    }

    if (!customId.startsWith('qa_btn:')) return;
    await interaction.deferUpdate().catch(() => {});

    const parts = customId.split(':');
    if (parts.length < 3) return;

    const interactionId = parts[1];
    const answer = parts.slice(2).join(':'); // handle answers containing colons

    try {
      const qaRow = await prisma.qAInteraction.findUnique({
        where: { id: interactionId }
      });

      if (!qaRow) {
        return interaction.reply({ content: '❌ Q&A Interaction not found.', ephemeral: true });
      }

      if (qaRow.status !== 'pending') {
        return interaction.editReply({ 
          content: `❌ Question was already answered or timed out (Status: ${qaRow.status}).`,
          components: []
        });
      }

      // Update database
      await prisma.qAInteraction.update({
        where: { id: interactionId },
        data: {
          status: 'answered',
          answer: answer
        }
      });

      // Update Discord message, disable buttons
      await interaction.editReply({
        content: `✅ **Answered**: \`${answer}\` (clicked by ${interaction.user.username})`,
        components: [] // removes buttons
      });

      console.log(`[Discord Bot] Resolved QA ID ${interactionId} with button answer: "${answer}"`);
    } catch (err) {
      console.error('[Discord Bot] Button interaction failed:', err.message);
      interaction.editReply({ content: `❌ Error saving answer: ${err.message}`, components: [] }).catch(() => {});
    }
  });

  // Handle message replies (for free-text answers)
  client.on('messageCreate', async (message) => {
    if (message.author.bot) return;

    if (process.env.DISCORD_OWNER_ID && message.author.id !== process.env.DISCORD_OWNER_ID) {
      return;
    }

    const isDM = !message.guild;
    const isMentioned = message.mentions.has(client.user);

    // Check if the bot is mentioned or received a DM
    if (isMentioned || isDM) {
      await message.channel.sendTyping();
      const content = message.content.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
      
      try {
        // Fetch DB context
        const today = new Date().toISOString().split('T')[0];
        const jobsToday = await prisma.job.count({
          where: { capturedAt: { startsWith: today } }
        });
        const lastRunLog = await prisma.runLog.findFirst({ orderBy: { startedAt: 'desc' } });
        const recentStrongMatches = await prisma.job.findMany({
          where: { matchDecision: 'Strong Match' },
          orderBy: { capturedAt: 'desc' },
          take: 3,
          select: { title: true, company: true }
        });
        
        const context = {
          jobsToday,
          lastRun: lastRunLog ? lastRunLog.startedAt : 'Never',
          recentStrongMatches
        };

        let reply = await chatWithBot(content, context);
        
        if (reply.includes('[TRIGGER_SWEEP]')) {
          reply = reply.replace('[TRIGGER_SWEEP]', '').trim();
          reply += '\n\n🔄 **Triggering a manual job sweep now...**';
          
          // Spawn the automation script
          const p = spawn('node', ['src/naukri-automation.js'], { detached: true, stdio: 'ignore' });
          p.unref();
        }

        return message.reply(reply);
      } catch (err) {
        console.error('[Discord Bot] Chat error:', err.message);
        return message.reply("❌ Error processing chat request.");
      }
    }

    // Check if it's a reply to another message (Q&A handler)
    if (!message.reference || !message.reference.messageId) return;

    try {
      const repliedMsg = await message.channel.messages.fetch(message.reference.messageId);
      if (!repliedMsg.author.bot) return; // Must reply to our bot

      const embed = repliedMsg.embeds?.[0];
      if (!embed) return;

      const footerText = embed.footer?.text || '';
      if (!footerText.includes('Stealth Job Automachine • ID:')) return;

      const interactionId = footerText.split('ID: ')[1]?.trim();
      if (!interactionId) return;

      const qaRow = await prisma.qAInteraction.findUnique({
        where: { id: interactionId }
      });

      if (!qaRow) {
        return message.reply('❌ Q&A Interaction not found in database.');
      }

      if (qaRow.status !== 'pending') {
        return message.reply(`❌ This question has already been answered or timed out (Status: ${qaRow.status}).`);
      }

      const answer = message.content.trim();

      // Update database
      await prisma.qAInteraction.update({
        where: { id: interactionId },
        data: {
          status: 'answered',
          answer: answer
        }
      });

      // Update the bot's message
      await repliedMsg.edit({
        content: `✅ **Answered**: \`${answer}\` (via text reply by ${message.author.username})`,
        components: [] // remove default buttons if present
      });

      // React to user's message to confirm receipt
      await message.react('✅');

      console.log(`[Discord Bot] Resolved QA ID ${interactionId} with text reply: "${answer}"`);
    } catch (err) {
      console.error('[Discord Bot] Message reply processing failed:', err.message);
      message.reply(`❌ Failed to process reply: ${err.message}`).catch(() => {});
    }
  });

  client.on('error', (err) => {
    console.error('[Discord Bot] Client error:', err.message);
  });

  client.login(botToken).catch((err) => {
    console.error('[Discord Bot] Failed to log in to Discord gateway:', err.message);
  });

  return client;
}
