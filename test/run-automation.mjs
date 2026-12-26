import automationCore from './automation-core.suite.mjs';
import automationArbiter from './automation-arbiter.suite.mjs';
import automationPackages from './automation-packages.suite.mjs';
import automationExperience from './automation-experience.suite.mjs';
import automationExperienceJs from './automation-experience-js.suite.mjs';
import automationTriggers from './automation-triggers.suite.mjs';

const suites = [
  ['core', automationCore],
  ['arbiter', automationArbiter],
  ['packages', automationPackages],
  ['experience', automationExperience],
  ['experience-js', automationExperienceJs],
  ['triggers', automationTriggers],
];

let passed = 0;
let failed = 0;
for (const [suiteName, tests] of suites) {
  for (const test of tests) {
    try {
      await test.fn();
      passed += 1;
      console.log('ok - ' + suiteName + ' / ' + test.name);
    } catch (error) {
      failed += 1;
      console.error('not ok - ' + suiteName + ' / ' + test.name);
      console.error(error && error.stack ? error.stack : String(error));
    }
  }
}

console.log('automation tests: ' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) process.exitCode = 1;
