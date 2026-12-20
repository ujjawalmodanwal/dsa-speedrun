const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

globalThis.window = globalThis;
require(path.resolve(__dirname, '..', 'docs', 'core.js'));
require(path.resolve(__dirname, '..', 'docs', 'questions.js'));

const core = globalThis.window.DSA_CORE;
const questions = globalThis.window.DSA_QUESTIONS;
const questionsPath = path.resolve(__dirname, '..', 'docs', 'questions.js');

function collectCoreProblems() {
  const byLc = new Map();
  for (const topic of core) {
    for (const pat of topic.patterns) {
      for (const prob of pat.problems) {
        byLc.set(prob.lc, {
          lc: prob.lc,
          title: prob.t,
          topic: topic.topic,
        });
      }
    }
  }
  return byLc;
}

const BANNED_RULES = [
  { term: 'hash map', pattern: /\bhash[- ]?maps?\b/i, titlePattern: /\bhash[- ]?maps?\b/i },
  { term: 'hash set', pattern: /\bhash[- ]?sets?\b/i, titlePattern: /\bhash[- ]?sets?\b/i },
  { term: 'stack', pattern: /\bstacks?\b/i, titlePattern: /\bstacks?\b/i },
  { term: 'queue', pattern: /\bqueues?\b/i, titlePattern: /\bqueues?\b/i },
  { term: 'heap', pattern: /\bheaps?\b/i, titlePattern: /\bheaps?\b/i },
  { term: 'priority queue', pattern: /\bpriority[- ]?queues?\b/i, titlePattern: /\bpriority[- ]?queues?\b/i },
  { term: 'two pointers', pattern: /\btwo[- ]?pointers?\b/i, titlePattern: /\btwo[- ]?pointers?\b/i },
  { term: 'sliding window', pattern: /\bsliding[- ]?windows?\b/i, titlePattern: /\bsliding[- ]?windows?\b/i },
  { term: 'binary search', pattern: /\bbinary search(?:es)?\b/i, titlePattern: /\bbinary search(?:es)?\b/i },
  { term: 'prefix sum', pattern: /\bprefix[- ]?sums?\b/i, titlePattern: /\bprefix[- ]?sums?\b/i },
  { term: 'DFS', pattern: /\bdfs\b/i, titlePattern: /\bdfs\b/i },
  { term: 'BFS', pattern: /\bbfs\b/i, titlePattern: /\bbfs\b/i },
  { term: 'union find', pattern: /\bunion[- ]?find\b/i, titlePattern: /\bunion[- ]?find\b/i },
  { term: 'topological', pattern: /\btopological(?:ly)?\b/i, titlePattern: /\btopological(?:ly)?\b/i },
  { term: 'Dijkstra', pattern: /\bdijkstra(?:'s)?\b/i, titlePattern: /\bdijkstra(?:'s)?\b/i },
  { term: 'trie', pattern: /\btries?\b/i, titlePattern: /\btries?\b/i },
  { term: 'greedy', pattern: /\bgreed(?:y|ily)\b/i, titlePattern: /\bgreed(?:y|ily)\b/i },
  { term: 'dynamic programming', pattern: /\bdynamic programming\b/i, titlePattern: /\bdynamic programming\b/i },
  { term: 'memoization', pattern: /\bmemoiz(?:e|ed|ing|ation)\b/i, titlePattern: /\bmemoiz(?:e|ed|ing|ation)\b/i },
  { term: 'backtracking', pattern: /\bbacktrack(?:s|ed|ing)?\b/i, titlePattern: /\bbacktrack(?:s|ed|ing)?\b/i },
  { term: 'bitmask', pattern: /\bbit[- ]?masks?\b/i, titlePattern: /\bbit[- ]?masks?\b/i },
  { term: 'monotonic', pattern: /\bmonotonic(?:ally)?\b/i, titlePattern: /\bmonotonic(?:ally)?\b/i },
];

const FIELD_LIMITS = { q: 340, g: 180, e: 240, c: 200 };

test('window.DSA_QUESTIONS matches core problems ordered ascending by lc', () => {
  assert.ok(questions && typeof questions === 'object' && !Array.isArray(questions));
  const coreByLc = collectCoreProblems();
  const questionLcs = Object.keys(questions).map(Number);
  const expectedCount = coreByLc.size;

  assert.ok(expectedCount > 0, 'Expected core problems in docs/core.js');
  assert.equal(questionLcs.length, expectedCount);

  for (const lc of coreByLc.keys()) {
    assert.ok(Object.hasOwn(questions, lc), `Missing core problem lc ${lc}`);
  }
  for (const lc of questionLcs) {
    assert.ok(coreByLc.has(lc), `Unexpected non-core lc ${lc}`);
  }

  const src = fs.readFileSync(questionsPath, 'utf8');
  assert.match(src, /^\/\/ /);
  const fileOrder = [...src.matchAll(/^  (\d+): \{$/gm)].map((m) => Number(m[1]));
  assert.equal(fileOrder.length, expectedCount);
  for (let i = 1; i < fileOrder.length; i += 1) {
    assert.ok(fileOrder[i] > fileOrder[i - 1], `Out-of-order lc ${fileOrder[i]} after ${fileOrder[i - 1]}`);
  }
  for (const field of ['q', 'g', 'e', 'c']) {
    const fieldLines = [...src.matchAll(new RegExp(`^    ${field}: `, 'gm'))];
    assert.equal(fieldLines.length, expectedCount, `Expected ${expectedCount} one-per-line ${field} properties`);
  }
});

test('every entry has non-empty q, g, e, c within character limits and format rules', () => {
  const coreByLc = collectCoreProblems();

  for (const lc of coreByLc.keys()) {
    const entry = questions[lc];
    assert.deepEqual(Object.keys(entry).sort(), ['c', 'e', 'g', 'q'], `Bad keys for lc ${lc}`);

    for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
      const val = entry[field];
      assert.equal(typeof val, 'string', `lc ${lc}.${field} must be a string`);
      assert.ok(val.trim().length > 0, `lc ${lc}.${field} must be non-empty`);
      assert.ok(val.length <= limit, `lc ${lc}.${field} length ${val.length} exceeds ${limit}`);
    }

    assert.match(entry.g, /^[A-Z][a-z]+/, `lc ${lc}.g must start with an uppercase verb: ${entry.g}`);
    assert.ok(entry.e.includes(' → '), `lc ${lc}.e must contain " → ": ${entry.e}`);
    const parts = entry.e.split(' → ');
    assert.equal(parts.length, 2, `lc ${lc}.e must have one arrow: ${entry.e}`);
    assert.ok(parts[0].trim().length > 0 && parts[1].trim().length > 0, `lc ${lc}.e missing side: ${entry.e}`);
  }
});

test('no field contains banned technique or structure terms unless named in the title', () => {
  const coreByLc = collectCoreProblems();

  for (const [lc, info] of coreByLc.entries()) {
    const entry = questions[lc];
    for (const field of ['q', 'g', 'e', 'c']) {
      const text = entry[field];
      for (const rule of BANNED_RULES) {
        if (rule.pattern.test(text)) {
          assert.ok(
            rule.titlePattern.test(info.title),
            `lc ${lc} ("${info.title}").${field} contains banned term "${rule.term}": ${text}`
          );
        }
      }
    }
  }
});
