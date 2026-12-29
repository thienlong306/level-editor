import { expect, it } from 'vitest';
import { readReport } from '../server/game';

it('reads the failures out of a report of the tests', () => {
  const xml = '<testsuite name="T" tests="2" skipped="0"><testcase name="fine()" classname="T" time="0"/><testcase name="bad()" classname="T" time="0"><failure message="org.opentest4j.AssertionFailedError: cup &lt;1&gt; is hidden ==&gt; expected: &lt;true&gt; but was: &lt;false&gt;" type="x">stack</failure></testcase></testsuite>';
  expect(readReport(xml)).toEqual({ count: 2, failures: [{ test: 'bad', message: 'cup <1> is hidden' }] });
});
