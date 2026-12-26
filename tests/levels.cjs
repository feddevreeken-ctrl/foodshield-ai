// The four steps and the season states, taken from js/fs-crop-signal.js itself, so a view test sees the rows as the page does.
const fs = require('fs'), src = fs.readFileSync(require('path').join(__dirname, '../js/fs-crop-signal.js'), 'utf8');
const { WORD, settle, stateText } = new Function(src.slice(src.indexOf('  var WORD ='), src.indexOf('\n', src.indexOf('  function stateText('))) + '\nreturn { WORD: WORD, settle: settle, stateText: stateText };')();
const ready = d => { d.regions.forEach(settle); Object.values(d.country_crops).forEach(L => L.forEach(settle)); return d; };
module.exports = { WORD, stateText, ready, RANK: { alert: 4, warning: 3, monitor: 2, watch: 1, none: 0, no_data: -1 } };
