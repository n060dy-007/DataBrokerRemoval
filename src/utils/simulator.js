/**
 * Supported statutory templates for deletion and escalation emails.
 */
export const LEGAL_TEMPLATES = [
  { id: 'ccpa', label: 'CCPA / CPRA', deadline: '45 days', authority: 'California Privacy Protection Agency (CPPA)' },
  { id: 'gdpr', label: 'GDPR Art. 17', deadline: '30 days', authority: 'relevant Data Protection Authority (DPA)' },
  { id: 'us_multistate', label: 'US Multi-State', deadline: '45 days', authority: 'applicable State Attorney General' },
  { id: 'escalation', label: 'Escalation', deadline: '10 business days', authority: 'CPPA, State Attorney General, or DPA' },
];

const FRAMEWORK_IDS = new Set(LEGAL_TEMPLATES.map((t) => t.id));

/**
 * Generates an email draft for data deletion requests under selectable privacy laws.
 * Runs locally in the browser; emails are only sent through the user's own email client.
 */
export const generateEmailTemplate = (broker, userData, framework = 'ccpa') => {
  const [, name, , , url, , , , email] = broker;
  const {
    fullName,
    email: userEmail,
    phone,
    address,
    city,
    state,
    aliases,
    previousAddresses,
  } = userData || {};

  const activeFramework = FRAMEWORK_IDS.has(framework) ? framework : 'ccpa';
  const displayName = fullName || '[Your Full Name]';
  const shortName = fullName || '[Your Name]';

  const idLines = [
    `- Full Name: ${displayName}`,
    `- Primary Email: ${userEmail || '[your@email.com]'}`,
    aliases ? `- Former Names / Aliases: ${aliases}` : '',
    phone ? `- Phone Number: ${phone}` : '',
    city || state ? `- Location: ${city || ''}${city && state ? ', ' : ''}${state || ''}` : '',
    address ? `- Current Address: ${address}` : '',
    previousAddresses ? `- Previous Addresses: ${previousAddresses}` : '',
  ].filter(Boolean).join('\n');

  let rawSubject = '';
  let intro = '';
  let requests = '';
  let closing = '';

  if (activeFramework === 'gdpr') {
    rawSubject = `GDPR Article 17 Erasure Request - ${shortName}`;
    intro = `My name is ${displayName} and I am exercising my right to erasure ("right to be forgotten") under Article 17 of the EU/UK General Data Protection Regulation (GDPR).`;
    requests = `I request that you:\n1. Permanently erase all personal data you hold or process about me without undue delay.\n2. Notify any downstream recipients, partners, or processors to erase copies and links to this data (Article 19).\n3. Confirm in writing once erasure is complete, including the date of completion.`;
    closing = 'Please respond within 30 calendar days as required under GDPR Article 12(3). If you decline or fail to respond, I reserve the right to lodge a complaint with the relevant Data Protection Authority (DPA).';
  } else if (activeFramework === 'us_multistate') {
    rawSubject = `State Privacy Deletion & Opt-Out Request - ${shortName}`;
    intro = `My name is ${displayName} and I am submitting a formal request to delete my personal data and opt out of its sale, sharing, and targeted advertising under applicable US state privacy laws (including TX TDPSA, VA VCDPA, CO CPA, CT CTDPA, OR OCPA, MT MCDPA, NJ NJDPA, and NH NHDPA).`;
    requests = `I request that you:\n1. Delete all personal data collected from or about me across your systems and downstream data stores.\n2. Cease selling, sharing, or licensing my personal data and opt me out of profiling or targeted advertising.\n3. Confirm in writing once my request has been fulfilled.`;
    closing = 'Please fulfill this request within 45 days as required by applicable state law, and provide instructions for appealing if any portion is denied.';
  } else if (activeFramework === 'escalation') {
    rawSubject = `OVERDUE FOLLOW-UP: Statutory Data Deletion Demand - ${shortName}`;
    intro = `My name is ${displayName}. I previously submitted a statutory request asking ${name} to delete my personal information and cease its sale or sharing. No confirmation of completion has been received within the statutory response window.`;
    requests = `I demand that you immediately:\n1. Permanently delete all personal data held about me and suppress future re-collection.\n2. Direct all service providers, partners, and downstream buyers to delete my records.\n3. Provide written confirmation of completion within 10 business days, including the name of your privacy contact.`;
    closing = 'If I do not receive written confirmation within 10 business days, I will escalate this matter by filing formal regulatory complaints with the CPPA, my State Attorney General, and/or the relevant Data Protection Authority (DPA).';
  } else {
    rawSubject = `CCPA/CPRA Data Deletion & Opt-Out Request - ${shortName}`;
    intro = `My name is ${displayName} and I am writing to formally request the permanent deletion of my personal information and to opt out of its sale or sharing pursuant to the California Consumer Privacy Act / California Privacy Rights Act (CCPA/CPRA, Cal. Civ. Code § 1798.105 and § 1798.120).`;
    requests = `I request that you:\n1. Delete all personal information you hold about me from your systems and archives.\n2. Direct any service providers, contractors, or third parties who received my data to also delete it.\n3. Add my identifying information to your suppression list and confirm completion in writing.`;
    closing = 'Please respond within 45 calendar days as required under CCPA/CPRA. If you fail to fulfill this request within the statutory deadline, I may escalate to the California Privacy Protection Agency (CPPA).';
  }

  const subject = rawSubject.replace(/[\r\n]+/g, ' ').trim();

  const body = `To whom it may concern at ${name},

${intro}

My identifying information for cross-reference is:
${idLines}

${requests}

${closing}

Best regards,
${displayName}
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
