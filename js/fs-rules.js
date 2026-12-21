/* FoodShield shared rules (2026-12-21). One place for rules that several views state, so their counts agree.
   - restrictionInForce: an export measure counts as "in force" when it has a cited source, is not historical or
     lifted, its end date has not passed, and an open-ended measure was reconfirmed within the last 90 days.
     Used by the home Now strip, the commodity briefs and the El Nino "Export decisions" plate. */
(function () {
  var DAY = 864e5;
  function restrictionInForce(r, now) {
    now = now || Date.now();
    if (!r || !r.source_url || !r.commodity) return false;
    if (String(r.status || '').toLowerCase() === 'historical' || r.lifted_date) return false;
    if (r.ends_date && Date.parse(r.ends_date + 'T23:59:59Z') < now) return false;
    var c = r.confirmed_date ? Date.parse(r.confirmed_date + 'T00:00:00Z') : NaN;
    if (!r.ends_date && !isNaN(c) && now - c > 90 * DAY) return false;
    return true;
  }
  window.FSRules = { restrictionInForce: restrictionInForce };
})();
