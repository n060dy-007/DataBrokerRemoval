/**
 * Generates an email draft for data deletion requests under CCPA, GDPR, and state privacy laws.
 * Runs locally in the browser; emails are only sent through the user's own email client.
 */
export const generateEmailTemplate = (broker, userData) => {
  const [, name, , , url, , , , email] = broker;
  const { fullName, email: userEmail, phone, address, city, state } = userData;

  const rawSubject = `Data Deletion Request Under CCPA/GDPR - ${fullName || '[Your Name]'}`;
  const subject = rawSubject.replace(/[\r\n]+/g, ' ').trim();

  const body = `To whom it may concern at ${name},

My name is ${fullName || '[Your Full Name]'} and I am writing to formally request the permanent deletion of any and all personal information you have collected, processed, or stored about me.

This request is made pursuant to applicable privacy laws (CCPA, CPRA, VCDPA, GDPR, and similar state/regional regulations).

My identifying information for cross-reference is:
- Full Name: ${fullName || '[Your Full Name]'}
- Primary Email: ${userEmail || '[your@email.com]'}
${phone ? `- Phone Number: ${phone}` : ''}
${city || state ? `- Location: ${city || ''}${city && state ? ', ' : ''}${state || ''}` : ''}
${address ? `- Physical Address: ${address}` : ''}

I request that you:
1. Delete all personal data you hold about me from your systems and backups.
2. Direct any service providers, partners, or data processors who received my data to also delete it.
3. Confirm in writing (email is acceptable) once the deletion is complete.

Please respond within the legally required timeframe (typically 45 days or less).

Best regards,
${fullName || '[Your Full Name]'}
${userEmail || ''}

---
Generated via d4t4.win Data Broker Removal`;

  let recipient = email;
  if (!recipient) {
    try {
      const hostname = new URL(url).hostname.replace(/^www\./, '');
      recipient = `privacy@${hostname}`;
    } catch {
      recipient = 'privacy@data-broker.com';
    }
  }

  const safeRecipient =
    String(recipient).replace(/[\r\n?&<>'"\s]/g, '') || 'privacy@data-broker.com';

  return {
    to: safeRecipient,
    subject,
    body,
    mailto: `mailto:${safeRecipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  };
};

/**
 * Copies a single formatted email draft to the clipboard.
 * Users can paste it into any email client or use the "Open in Mail Client" link.
 */
export async function createGmailDraft(to, subject, body) {
  try {
    const fullEmail = `To: ${to}\nSubject: ${subject}\n\n${body}`;
    await navigator.clipboard.writeText(fullEmail);
    return {
      ok: true,
      message: 'Email draft copied to clipboard. Paste it into your email client or click Open in Mail Client.'
    };
  } catch (error) {
    console.error('Clipboard failed:', error);
    return {
      ok: false,
      message: 'Could not copy to clipboard. Select and copy the text from the preview panel manually.'
    };
  }
}

/**
 * Copies multiple formatted email drafts into one clipboard block.
 */
export async function copyBatchDrafts(templates) {
  const total = templates.length;
  const combined = templates
    .map(
      (tpl, idx) =>
        `=== [${idx + 1}/${total}] ${tpl.brokerName} ===\nTo: ${tpl.to}\nSubject: ${tpl.subject}\n\n${tpl.body}`
    )
    .join('\n\n');

  try {
    await navigator.clipboard.writeText(combined);
    return {
      ok: true,
      message: `Copied ${total} email ${total === 1 ? 'draft' : 'drafts'} to your clipboard.`
    };
  } catch (error) {
    console.error('Batch clipboard failed:', error);
    return {
      ok: false,
      message: 'Could not copy batch drafts to clipboard. Try copying individual drafts instead.'
    };
  }
}

/**
 * Copies plain text to the clipboard.
 */
export async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function sanitizeHeaderValue(raw) {
  return String(raw || '').replace(/[\r\n]+/g, ' ').trim();
}

export function sanitizeFilename(raw) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'data-broker';
}

export function buildEmlContent(template, fromEmail = '') {
  const to = sanitizeHeaderValue(template?.to).replace(/[?&<>'"\s]/g, '');
  const subject = sanitizeHeaderValue(template?.subject);
  const safeFrom = sanitizeHeaderValue(fromEmail).replace(/[?&<>'"\s]/g, '');
  const body = String(template?.body || '').replace(/\r?\n/g, '\r\n');
  const headers = [];
  if (safeFrom && safeFrom.includes('@')) {
    headers.push(`From: ${safeFrom}`);
  }
  headers.push(
    `To: ${to}`,
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    'X-Unsent: 1',
  );
  return `${headers.join('\r\n')}\r\n\r\n${body}\r\n`;
}

export function downloadEmlDraft(brokerName, template, fromEmail = '') {
  try {
    const eml = buildEmlContent(template, fromEmail);
    const filename = `${sanitizeFilename(brokerName)}-deletion-request.eml`;
    const blob = new Blob([eml], { type: 'message/rfc822;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return { ok: true, filename };
  } catch (error) {
    console.error('EML download failed:', error);
    return { ok: false, error: 'download_failed' };
  }
}
