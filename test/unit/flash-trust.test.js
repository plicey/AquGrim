const assert = require('assert');
const flash = require('../../res/flash.js');

test('performance switches keep background and covered windows running', () => {
  const switches = new Set();
  flash.appendPerformanceSwitches({ commandLine: { appendSwitch: (name) => switches.add(name) } });
  [
    'disable-renderer-backgrounding',
    'disable-background-timer-throttling',
    'disable-backgrounding-occluded-windows'
  ].forEach((name) => assert.ok(switches.has(name), name));
});
