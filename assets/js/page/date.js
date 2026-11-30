/*
 * Dates in OpenTTD's long date format (STR_JUST_DATE_LONG): "8th Nov 2026".
 */
/* STR_MONTH_ABBREV_JAN .. DEC */
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/* STR_DAY_NUMBER_1ST .. 31ST */
function ordinal(day) {
  if (day % 10 === 1 && day !== 11) return day + "st";
  if (day % 10 === 2 && day !== 12) return day + "nd";
  if (day % 10 === 3 && day !== 13) return day + "rd";
  return day + "th";
}

export function longDate(date) {
  return ordinal(date.getDate()) + " " + MONTHS[date.getMonth()] + " " + date.getFullYear();
}
