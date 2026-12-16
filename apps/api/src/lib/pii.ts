export function maskPhone(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.length <= 4) {
    return '****';
  }
  const last4 = trimmed.slice(-4);
  const prefix = trimmed.startsWith('+') ? trimmed.slice(0, 3) : '';
  const maskedLen = Math.max(4, trimmed.length - prefix.length - 4);
  return `${prefix}${'*'.repeat(maskedLen)}${last4}`;
}

export function maskEmail(email: string): string {
  const atIdx = email.indexOf('@');
  if (atIdx <= 0) {
    return '***';
  }
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  const first = local.slice(0, 1);
  return `${first}***@${domain}`;
}

export function maskToken(token: string): string {
  if (token.length <= 8) {
    return '****';
  }
  return `${token.slice(0, 4)}****${token.slice(-4)}`;
}
