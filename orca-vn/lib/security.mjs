import { randomInt, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';

export function getLanIPv4Addresses() {
  const out = [];
  const nets = networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const item of entries || []) {
      if (item && item.family === 'IPv4' && !item.internal && item.address) {
        out.push(item.address);
      }
    }
  }
  return [...new Set(out)];
}

export function createSecurityContext({ lan = false, pin = '' } = {}) {
  const lanMode = Boolean(lan);
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '::1']);
  const lanIps = getLanIPv4Addresses();
  if (lanMode) {
    for (const ip of lanIps) {
      allowedHosts.add(ip);
    }
  }
  const rawPin = typeof pin === 'string' && pin.trim() ? pin.trim() : (process.env.ORCA_VN_PIN || '').trim();
  const effectivePin = lanMode ? rawPin || String(randomInt(100000, 1000000)) : '';

  return {
    lanMode,
    pinRequired: lanMode,
    pin: effectivePin,
    allowedHosts,
    lanIps,
  };
}

export function extractHostname(hostHeader) {
  if (typeof hostHeader !== 'string' || !hostHeader.trim()) {
    return '';
  }
  const raw = hostHeader.trim().toLowerCase();
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    if (end === -1) return '';
    return raw.slice(1, end);
  }
  const colonIdx = raw.indexOf(':');
  return colonIdx >= 0 ? raw.slice(0, colonIdx) : raw;
}

export function isHostAllowed(req, ctx) {
  const hostname = extractHostname(req.headers?.host);
  if (!hostname) return false;
  return ctx.allowedHosts.has(hostname);
}

export function isPinValid(req, ctx) {
  if (!ctx.pinRequired) return true;
  const headerVal = req.headers?.['x-orcavn-pin'];
  const provided = typeof headerVal === 'string' ? headerVal.trim() : '';
  if (!provided || !ctx.pin) return false;
  const expectedBuf = Buffer.from(ctx.pin, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function hasJsonContentType(req) {
  const ct = req.headers?.['content-type'];
  if (typeof ct !== 'string') return false;
  return ct.toLowerCase().includes('application/json');
}

export function applySecurityHeaders(res, isApi = false) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  if (isApi) {
    res.setHeader('Cache-Control', 'no-store');
  }
}

export function validateSafePathInput(value) {
  if (typeof value !== 'string') {
    return { ok: false, error: 'Đường dẫn phải là chuỗi ký tự.' };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { ok: false, error: 'Đường dẫn không được để trống.' };
  }
  if (trimmed.includes('\0')) {
    return { ok: false, error: 'Đường dẫn chứa ký tự null không hợp lệ.' };
  }
  return { ok: true, value: trimmed };
}
