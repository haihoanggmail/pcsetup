const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 20;
const MAX_TRACKED_IPS = 500;
const ipBuckets = new Map();

function safeDecode(value) {
  if (!value) return '';
  try {
    return decodeURIComponent(String(value));
  } catch {
    return String(value);
  }
}

function getClientIp(req, headers) {
  const forwardedFor = headers['x-forwarded-for'];
  const raw =
    (typeof forwardedFor === 'string' && forwardedFor.split(',')[0].trim()) ||
    headers['x-real-ip'] ||
    req.socket?.remoteAddress ||
    'unknown';
  return String(raw).slice(0, 64);
}

function checkRateLimit(ip) {
  const now = Date.now();
  if (ipBuckets.size >= MAX_TRACKED_IPS) {
    for (const [k, bucket] of ipBuckets.entries()) {
      if (now - bucket.windowStart > RATE_WINDOW_MS) {
        ipBuckets.delete(k);
      }
    }
    if (ipBuckets.size >= MAX_TRACKED_IPS) {
      const oldestKey = ipBuckets.keys().next().value;
      if (oldestKey) ipBuckets.delete(oldestKey);
    }
  }

  const bucket = ipBuckets.get(ip);
  if (!bucket || now - bucket.windowStart > RATE_WINDOW_MS) {
    ipBuckets.set(ip, { windowStart: now, count: 1 });
    return { allowed: true, retryAfterSec: 0 };
  }

  bucket.count += 1;
  if (bucket.count > RATE_MAX_REQUESTS) {
    const retryAfterSec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - bucket.windowStart)) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function parseDeviceSummary(ua = '') {
  const s = String(ua);
  let os = 'Unknown OS';
  if (/Windows NT 10\.0/i.test(s)) os = 'Windows 10/11';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (/Mac OS X/i.test(s)) os = 'macOS';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  let browser = 'Unknown Browser';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\//i.test(s)) browser = 'Opera';
  else if (/Chrome\//i.test(s)) browser = 'Chrome';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s)) browser = 'Safari';

  const deviceType = /Mobi|Android|iPhone|iPad/i.test(s) ? 'Mobile/Tablet' : 'Desktop';
  return `${deviceType} · ${os} · ${browser}`;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  const headers = req.headers || {};
  const ip = getClientIp(req, headers);
  const rate = checkRateLimit(ip);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'Quá nhiều yêu cầu ghi nhật ký, vui lòng thử lại sau.' });
  }

  const webhookUrl = String(process.env.GAS_WEBHOOK_URL || '').trim();
  const secret = String(process.env.GAS_SECRET || '').trim();

  if (!webhookUrl) {
    return res.status(200).json({ ok: true, skipped: true });
  }

  if (!secret || secret.length < 8) {
    return res.status(503).json({
      ok: false,
      error: 'GAS_SECRET bắt buộc phải được cấu hình trên máy chủ (tối thiểu 8 ký tự).'
    });
  }

  let parsedWebhook;
  try {
    parsedWebhook = new URL(webhookUrl);
  } catch {
    return res.status(500).json({ ok: false, error: 'GAS_WEBHOOK_URL không hợp lệ.' });
  }
  if (parsedWebhook.protocol !== 'https:') {
    return res.status(500).json({ ok: false, error: 'GAS_WEBHOOK_URL bắt buộc dùng HTTPS.' });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      if (body.length > 32_768) {
        return res.status(413).json({ ok: false, error: 'Payload vượt quá kích thước cho phép.' });
      }
      try {
        body = JSON.parse(body);
      } catch {
        return res.status(400).json({ ok: false, error: 'JSON không hợp lệ.' });
      }
    }
    body = body && typeof body === 'object' && !Array.isArray(body) ? body : {};

    const country = safeDecode(headers['x-vercel-ip-country'] || headers['cf-ipcountry'] || '');
    const city = safeDecode(headers['x-vercel-ip-city'] || '');
    const region = safeDecode(headers['x-vercel-ip-country-region'] || '');
    const lat = headers['x-vercel-ip-latitude'] || '';
    const lon = headers['x-vercel-ip-longitude'] || '';

    const locationParts = [city, region].filter(Boolean);
    if (lat && lon) locationParts.push(`${lat},${lon}`);
    const location = locationParts.join(', ');

    const ua = String(body.userAgent || headers['user-agent'] || '').slice(0, 300);
    const deviceSummary = [parseDeviceSummary(ua), String(body.screen || '').slice(0, 32), String(body.language || '').slice(0, 24)]
      .filter(Boolean)
      .join(' | ');

    const now = new Date();
    const appsCount = Number(body.appsCount);
    const payload = {
      secret,
      time: now.toISOString(),
      timeLocal: now.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
      event: body.event === 'download' ? 'download' : 'visit',
      device: deviceSummary,
      location,
      country,
      ip,
      file: String(body.file || '').slice(0, 80),
      appsCount: Number.isFinite(appsCount) && appsCount >= 0 && appsCount <= 200 ? appsCount : 0,
      apps: Array.isArray(body.apps) ? body.apps.slice(0, 60).map((x) => String(x).slice(0, 80)) : [],
      timezone: String(body.timezone || '').slice(0, 64),
      referrer: String(body.referrer || '').slice(0, 200),
      userAgent: ua
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const gasRes = await fetch(parsedWebhook.href, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      return res.status(200).json({ ok: gasRes.ok });
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return res.status(200).json({ ok: true, skipped: true });
  }
}
