function escapeHtml(val: string | number | null | undefined): string {
  const s = String(val ?? '');
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeAccent(color?: string | null): string {
  if (color && /^#[0-9a-fA-F]{6}$/.test(color.trim())) return color.trim();
  return '#0F766E';
}

function renderShell(params: {
  shopName: string;
  logoUrl?: string | null;
  accentColor?: string | null;
  title: string;
  preheader: string;
  bodyHtml: string;
  footerNote: string;
  unsubscribeUrl?: string | null;
}): string {
  const accent = safeAccent(params.accentColor);
  const logoBlock = params.logoUrl
    ? `<img src="${escapeHtml(params.logoUrl)}" alt="${escapeHtml(params.shopName)}" width="44" height="44" style="border-radius:10px;object-fit:cover;display:block;border:1px solid #e4e4e7;" />`
    : `<div style="width:44px;height:44px;border-radius:10px;background:${accent};color:#ffffff;font-weight:700;font-size:18px;line-height:44px;text-align:center;">${escapeHtml(params.shopName.slice(0, 1).toUpperCase())}</div>`;

  const unsubHtml = params.unsubscribeUrl
    ? `<p style="margin:12px 0 0 0;font-size:12px;color:#71717a;">Don't want promotional emails from ${escapeHtml(params.shopName)}? <a href="${escapeHtml(params.unsubscribeUrl)}" style="color:${accent};text-decoration:underline;">Unsubscribe</a></p>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#faf8f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(params.preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#faf8f5;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:24px 28px;border-bottom:1px solid #f4f4f5;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td width="56" valign="middle">${logoBlock}</td>
                  <td valign="middle">
                    <div style="font-size:16px;font-weight:700;color:#18181b;">${escapeHtml(params.shopName)}</div>
                    <div style="font-size:12px;color:#71717a;margin-top:2px;">${escapeHtml(params.title)}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:20px 28px;background-color:#fafaf9;border-top:1px solid #f4f4f5;font-size:12px;color:#71717a;line-height:1.5;">
              <div>${escapeHtml(params.footerNote)}</div>
              ${unsubHtml}
              <div style="margin-top:8px;color:#a1a1aa;">Powered by QRDine</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export interface PaymentConfirmationTemplateInput {
  shopName: string;
  logoUrl?: string | null;
  accentColor?: string | null;
  branchName?: string | null;
  customerName: string;
  orderReference: string;
  amountFormatted: string;
  currency: string;
  paymentMethod: string;
  paidAtFormatted: string;
  statusLabel: string;
}

export function renderPaymentConfirmationEmail(input: PaymentConfirmationTemplateInput) {
  const subject = `Payment Confirmed (${input.orderReference}) — ${input.shopName}`;
  const branchRow = input.branchName
    ? `<tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Branch</td><td align="right" style="padding:8px 0;color:#18181b;font-size:13px;font-weight:600;">${escapeHtml(input.branchName)}</td></tr>`
    : '';

  const bodyHtml = `
    <div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#ecfdf5;color:#065f46;font-size:12px;font-weight:600;margin-bottom:14px;">
      ${escapeHtml(input.statusLabel)}
    </div>
    <h1 style="margin:0 0 8px 0;font-size:20px;line-height:1.3;color:#18181b;">Thank you, ${escapeHtml(input.customerName)}!</h1>
    <p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#52525b;">
      Your payment at <strong>${escapeHtml(input.shopName)}</strong> has been confirmed.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #e4e4e7;border-bottom:1px solid #e4e4e7;padding:8px 0;">
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Order Reference</td><td align="right" style="padding:8px 0;color:#18181b;font-size:13px;font-weight:600;">${escapeHtml(input.orderReference)}</td></tr>
      ${branchRow}
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Amount Paid</td><td align="right" style="padding:8px 0;color:#18181b;font-size:15px;font-weight:700;">${escapeHtml(input.amountFormatted)} (${escapeHtml(input.currency)})</td></tr>
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Payment Method</td><td align="right" style="padding:8px 0;color:#18181b;font-size:13px;font-weight:600;">${escapeHtml(input.paymentMethod)}</td></tr>
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Date &amp; Time</td><td align="right" style="padding:8px 0;color:#18181b;font-size:13px;">${escapeHtml(input.paidAtFormatted)}</td></tr>
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Status</td><td align="right" style="padding:8px 0;color:#065f46;font-size:13px;font-weight:600;">${escapeHtml(input.statusLabel)}</td></tr>
    </table>
  `;

  const html = renderShell({
    shopName: input.shopName,
    logoUrl: input.logoUrl,
    accentColor: input.accentColor,
    title: 'Payment Confirmation',
    preheader: `Payment of ${input.amountFormatted} confirmed for ${input.orderReference}`,
    bodyHtml,
    footerNote: `This receipt confirms your verified payment with ${input.shopName}.`,
  });

  const text = [
    `${input.shopName} — Payment Confirmation`,
    `Hello ${input.customerName},`,
    `Your payment has been confirmed.`,
    `Order Reference: ${input.orderReference}`,
    input.branchName ? `Branch: ${input.branchName}` : null,
    `Amount Paid: ${input.amountFormatted} (${input.currency})`,
    `Payment Method: ${input.paymentMethod}`,
    `Date & Time: ${input.paidAtFormatted}`,
    `Status: ${input.statusLabel}`,
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, html, text };
}

export interface SeatBookingConfirmationTemplateInput {
  shopName: string;
  logoUrl?: string | null;
  accentColor?: string | null;
  branchName?: string | null;
  customerName: string;
  bookingReference: string;
  bookingDateTimeFormatted: string;
  partySize: number;
  tableDetails?: string | null;
  statusLabel: string;
}

export function renderSeatBookingConfirmationEmail(input: SeatBookingConfirmationTemplateInput) {
  const subject = `Seat Booking Confirmed (${input.bookingReference}) — ${input.shopName}`;
  const branchRow = input.branchName
    ? `<tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Branch</td><td align="right" style="padding:8px 0;color:#18181b;font-size:13px;font-weight:600;">${escapeHtml(input.branchName)}</td></tr>`
    : '';
  const tableRow = input.tableDetails
    ? `<tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Seat / Table</td><td align="right" style="padding:8px 0;color:#18181b;font-size:13px;font-weight:600;">${escapeHtml(input.tableDetails)}</td></tr>`
    : '';

  const bodyHtml = `
    <div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#ecfdf5;color:#065f46;font-size:12px;font-weight:600;margin-bottom:14px;">
      ${escapeHtml(input.statusLabel)}
    </div>
    <h1 style="margin:0 0 8px 0;font-size:20px;line-height:1.3;color:#18181b;">Booking Confirmed, ${escapeHtml(input.customerName)}!</h1>
    <p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#52525b;">
      We look forward to hosting you at <strong>${escapeHtml(input.shopName)}</strong>.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #e4e4e7;border-bottom:1px solid #e4e4e7;padding:8px 0;">
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Booking Reference</td><td align="right" style="padding:8px 0;color:#18181b;font-size:13px;font-weight:600;">${escapeHtml(input.bookingReference)}</td></tr>
      ${branchRow}
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Date &amp; Time</td><td align="right" style="padding:8px 0;color:#18181b;font-size:13px;font-weight:600;">${escapeHtml(input.bookingDateTimeFormatted)}</td></tr>
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Guests</td><td align="right" style="padding:8px 0;color:#18181b;font-size:13px;font-weight:600;">${input.partySize}</td></tr>
      ${tableRow}
      <tr><td style="padding:8px 0;color:#71717a;font-size:13px;">Status</td><td align="right" style="padding:8px 0;color:#065f46;font-size:13px;font-weight:600;">${escapeHtml(input.statusLabel)}</td></tr>
    </table>
  `;

  const html = renderShell({
    shopName: input.shopName,
    logoUrl: input.logoUrl,
    accentColor: input.accentColor,
    title: 'Seat Booking Confirmation',
    preheader: `Your table booking ${input.bookingReference} at ${input.shopName} is confirmed`,
    bodyHtml,
    footerNote: `This confirmation was issued for your reservation at ${input.shopName}.`,
  });

  const text = [
    `${input.shopName} — Seat Booking Confirmation`,
    `Hello ${input.customerName},`,
    `Your seat booking is confirmed.`,
    `Booking Reference: ${input.bookingReference}`,
    input.branchName ? `Branch: ${input.branchName}` : null,
    `Date & Time: ${input.bookingDateTimeFormatted}`,
    `Guests: ${input.partySize}`,
    input.tableDetails ? `Seat / Table: ${input.tableDetails}` : null,
    `Status: ${input.statusLabel}`,
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, html, text };
}

export interface MarketingCampaignTemplateInput {
  shopName: string;
  logoUrl?: string | null;
  accentColor?: string | null;
  subject: string;
  previewText?: string | null;
  bodyHtml: string;
  bodyText: string;
  unsubscribeUrl: string;
}

export function renderMarketingCampaignEmail(input: MarketingCampaignTemplateInput) {
  const html = renderShell({
    shopName: input.shopName,
    logoUrl: input.logoUrl,
    accentColor: input.accentColor,
    title: 'Special Update',
    preheader: input.previewText || input.subject,
    bodyHtml: `<div style="font-size:14px;line-height:1.65;color:#27272a;">${input.bodyHtml}</div>`,
    footerNote: `You received this email because you opted in to marketing updates from ${input.shopName}.`,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  const text = `${input.bodyText}\n\n---\nUnsubscribe: ${input.unsubscribeUrl}`;
  return { subject: input.subject, html, text };
}
