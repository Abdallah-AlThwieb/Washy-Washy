/* ===========================================================================
 * THE ONLY FILE YOU NEED TO EDIT.
 *
 * Every page pulls the company identity from here. A payment gateway's
 * activation team checks these against your commercial registration and your
 * bank certificate — if they disagree, the application is rejected, so fill
 * them in from the documents themselves rather than from memory.
 *
 * While any value still starts with "[[", every page shows a loud red banner
 * saying the site is not ready to submit. That banner is deliberate: it is
 * much cheaper than having a reviewer find the placeholder.
 * ======================================================================== */

window.WASHY = {
  // ── Legal identity — must match the سجل تجاري exactly ──────────────────
  legalNameEn: '[[Registered company name, exactly as on the commercial registration]]',
  legalNameAr: '[[الاسم التجاري كما هو في السجل التجاري]]',
  registrationNumber: '[[Commercial registration number / رقم السجل التجاري]]',
  taxNumber: '[[National tax number, or delete this line if not registered for GST]]',

  // ── Registered address — a real, physical, verifiable address ──────────
  addressEn: '[[Street, building, district]], Amman, Jordan',
  addressAr: '[[الشارع، المبنى، المنطقة]]، عمّان، الأردن',

  // ── Contact. The email MUST be on your own domain. ─────────────────────
  // Gateways reject gmail/hotmail addresses on the merchant application —
  // it is one of the most common reasons an otherwise fine application
  // bounces back.
  email: 'support@[[yourdomain]].jo',
  phone: '+962 [[7X XXX XXXX]]',
  whatsapp: '+962 [[7X XXX XXXX]]',

  // ── Where this site will live, with https:// ───────────────────────────
  site: 'https://[[yourdomain]].jo',

  // ── Support hours, shown on the contact card ───────────────────────────
  supportHoursEn: 'Every day, 08:00 – 22:00 (Amman)',
  supportHoursAr: 'يومياً من ٨:٠٠ صباحاً حتى ١٠:٠٠ مساءً (بتوقيت عمّان)',

  // ── Date these policies took effect. Update when you change them. ──────
  effectiveDateEn: '[[e.g. 1 September 2026]]',
  effectiveDateAr: '[[مثال: ١ أيلول ٢٠٢٦]]',
};
