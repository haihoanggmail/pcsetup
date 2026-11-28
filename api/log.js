function safeDecode(value) {
  if (!value) return '';
  try {
    return decodeURIComponent(String(value));
  } catch {
    return String(value);
  }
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

  const webhookUrl = process.env.GAS_WEBHOOK_URL;
  const secret = process.env.GAS_SECRET || '';

  if (!webhookUrl) {
    return res.status(200).json({ ok: true, skipped: true });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }
    body = body && typeof body === 'object' ? body : {};

    const headers = req.headers || {};
    const forwardedFor = headers['x-forwarded-for'];
    const ip =
      (typeof forwardedFor === 'string' && forwardedFor.split(',')[0].trim()) ||
      headers['x-real-ip'] ||
      req.socket?.remoteAddress ||
      '';

    const country = safeDecode(headers['x-vercel-ip-country'] || headers['cf-ipcountry'] || '');
    const city = safeDecode(headers['x-vercel-ip-city'] || '');
    const region = safeDecode(headers['x-vercel-ip-country-region'] || '');
    const lat = headers['x-vercel-ip-latitude'] || '';
    const lon = headers['x-vercel-ip-longitude'] || '';

    const locationParts = [city, region].filter(Boolean);
    if (lat && lon) locationParts.push(`${lat},${lon}`);
    const location = locationParts.join(', ');

    const ua = String(body.userAgent || headers['user-agent'] || '').slice(0, 300);
    const deviceSummary = [parseDeviceSummary(ua), body.screen, body.language].filter(Boolean).join(' | ');

    const now = new Date();
    const payload = {
      secret,
      time: now.toISOString(),
      timeLocal: now.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
      event: body.event === 'download' ? 'download' : 'visit',
      device: deviceSummary,
      location,
      country,
      ip: String(ip).slice(0, 64),
      file: String(body.file || '').slice(0, 80),
      appsCount: Number.isFinite(Number(body.appsCount)) ? Number(body.appsCount) : 0,
      apps: Array.isArray(body.apps) ? body.apps.slice(0, 60).map((x) => String(x).slice(0, 80)) : [],
      timezone: String(body.timezone || '').slice(0, 64),
      referrer: String(body.referrer || '').slice(0, 200),
      userAgent: ua
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const gasRes = await fetch(webhookUrl, {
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
    // Gracefully ignore upstream/network blocks
    return res.status(200).json({ ok: true, skipped: true });
  }
}
