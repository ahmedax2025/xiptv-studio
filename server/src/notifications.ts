import { v4 as uuidv4 } from 'uuid';
import { db, getSetting } from './db.js';
import type { AlertItem } from './types.js';

export async function emitAlert(
  severity: AlertItem['severity'],
  category: string,
  title: string,
  message: string,
  channelId = ''
): Promise<AlertItem> {
  const alert: AlertItem = {
    id: uuidv4(),
    severity,
    category,
    title,
    message,
    channel_id: channelId,
    acknowledged: 0,
    created_at: new Date().toISOString()
  };

  db.prepare(
    'INSERT INTO alerts (id, severity, category, title, message, channel_id, acknowledged, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
  ).run(alert.id, alert.severity, alert.category, alert.title, alert.message, alert.channel_id, alert.created_at);

  // Dispatch external notifications asynchronously (never block playout)
  dispatchExternalNotifications(alert).catch(() => {});
  return alert;
}

async function dispatchExternalNotifications(alert: AlertItem): Promise<void> {
  const tgToken = getSetting('telegram_bot_token', '').trim();
  const tgChatId = getSetting('telegram_chat_id', '').trim();
  const webhookUrl = getSetting('webhook_url', '').trim();

  const icon = alert.severity === 'critical' ? '🚨' : alert.severity === 'warning' ? '⚠️' : 'ℹ️';
  const text = `${icon} *XIPTV STUDIO — ${alert.title}*\n${alert.message}`;

  if (tgToken && tgChatId) {
    try {
      await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: tgChatId,
          text,
          parse_mode: 'Markdown'
        }),
        signal: AbortSignal.timeout(5000)
      });
    } catch {
      // ignore network failure
    }
  }

  if (webhookUrl && /^https?:\/\//i.test(webhookUrl)) {
    try {
      await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'XIPTV STUDIO',
          ...alert
        }),
        signal: AbortSignal.timeout(5000)
      });
    } catch {
      // ignore
    }
  }
}
