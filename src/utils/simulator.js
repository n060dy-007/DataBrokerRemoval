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
