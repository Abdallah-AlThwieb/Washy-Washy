/* ===========================================================================
 * Washy Washy — public site behaviour.
 *
 * Three jobs, no dependencies:
 *   1. Fill company details from company.js into every [data-co] element.
 *   2. Shout if any of those details is still a placeholder.
 *   3. Switch language (Arabic default) and mirror the layout to RTL.
 *
 * Everything here writes through textContent / createElement rather than
 * innerHTML — the values are ours, but a site that takes payments should not
 * contain the habit at all.
 * ======================================================================== */

(function () {
  'use strict';

  var CO = window.WASHY || {};
  var STORAGE_KEY = 'washy.lang';

  // ── 1. Company details ───────────────────────────────────────────────────
  // <span data-co="email"></span> becomes the email. Keys ending in En/Ar are
  // resolved against the active language, so pages write data-co="legalName".

  function resolve(key, lang) {
    var suffixed = key + (lang === 'ar' ? 'Ar' : 'En');
    if (Object.prototype.hasOwnProperty.call(CO, suffixed)) return CO[suffixed];
    if (Object.prototype.hasOwnProperty.call(CO, key)) return CO[key];
    return '';
  }

  function fillCompany(lang) {
    document.querySelectorAll('[data-co]').forEach(function (el) {
      var key = el.getAttribute('data-co');
      var value = resolve(key, lang);
      el.textContent = value;

      // Make contact details actually usable, not just readable.
      if (el.tagName === 'A') {
        if (key === 'email') el.href = 'mailto:' + value;
        else if (key === 'phone' || key === 'whatsapp') el.href = 'tel:' + value.replace(/\s/g, '');
        else if (key === 'site') el.href = value;
      }
    });
  }

  // ── 2. Placeholder guard ─────────────────────────────────────────────────
  // Submitting a merchant application against a site that still says
  // "[[yourdomain]]" wastes a review cycle, and review cycles are measured in
  // days. Better to be impossible to miss.

  function checkPlaceholders() {
    var banner = document.getElementById('placeholder-warning');
    if (!banner) return;

    var unfilled = Object.keys(CO).filter(function (k) {
      return typeof CO[k] === 'string' && CO[k].indexOf('[[') !== -1;
    });

    banner.textContent = '';
    if (unfilled.length === 0) {
      banner.classList.remove('show');
      return;
    }

    banner.classList.add('show');
    banner.appendChild(document.createTextNode(
      'This site is NOT ready to submit to a payment provider — ' +
      unfilled.length + ' company detail' + (unfilled.length === 1 ? '' : 's') +
      ' still unset in '
    ));

    var file = document.createElement('code');
    file.textContent = 'assets/company.js';
    banner.appendChild(file);
    banner.appendChild(document.createTextNode(': '));

    unfilled.forEach(function (key, i) {
      if (i > 0) banner.appendChild(document.createTextNode(' '));
      var tag = document.createElement('code');
      tag.textContent = key;
      banner.appendChild(tag);
    });
  }

  // ── 3. Language ──────────────────────────────────────────────────────────

  function apply(lang) {
    var root = document.documentElement;
    root.setAttribute('lang', lang);
    root.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    fillCompany(lang);

    document.querySelectorAll('.lang-toggle').forEach(function (btn) {
      // The button always offers the *other* language.
      btn.textContent = lang === 'ar' ? 'English' : 'العربية';
      btn.setAttribute('aria-label', lang === 'ar' ? 'Switch to English' : 'التبديل إلى العربية');
    });

    try { localStorage.setItem(STORAGE_KEY, lang); } catch (e) { /* private mode */ }
  }

  function initial() {
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'ar' || saved === 'en') return saved;
    } catch (e) { /* private mode */ }
    // Arabic is the default: it is the language most of the market reads.
    return (navigator.language || '').slice(0, 2) === 'en' ? 'en' : 'ar';
  }

  function boot() {
    apply(initial());
    checkPlaceholders();
    document.querySelectorAll('.lang-toggle').forEach(function (btn) {
      btn.addEventListener('click', function () {
        apply(document.documentElement.getAttribute('lang') === 'ar' ? 'en' : 'ar');
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
