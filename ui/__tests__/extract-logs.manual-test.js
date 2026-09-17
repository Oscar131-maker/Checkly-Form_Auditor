// Manual, throwaway verification for extractPerCheckLogs() parsing logic.
// Run with: node ui/__tests__/extract-logs.manual-test.js
// Not wired into any test runner; delete once verified if not needed long-term.

function stripAnsi(str) {
  // eslint-disable-next-line no-control-regex
  return (str || '').replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '')
}

function findNextUnindentedLineStart(output, fromIndex) {
  let idx = fromIndex
  while (idx < output.length) {
    const nextLineEnd = output.indexOf('\n', idx)
    const lineEnd = nextLineEnd === -1 ? output.length : nextLineEnd
    const line = output.slice(idx, lineEnd)
    if (line.trim() !== '' && !/^\s/.test(line)) {
      return idx
    }
    idx = nextLineEnd === -1 ? output.length : nextLineEnd + 1
  }
  return output.length
}

function extractPerCheckLogs(rawOutput, checkNames) {
  const output = stripAnsi(rawOutput)
  const positions = []

  for (const name of checkNames) {
    if (!name) continue
    let searchFrom = 0
    while (searchFrom < output.length) {
      const idx = output.indexOf(name, searchFrom)
      if (idx === -1) break
      const lineStart = output.lastIndexOf('\n', idx) + 1
      const prefix = output.slice(lineStart, idx)
      if (/^[^\s]{0,2}\s?$/.test(prefix)) {
        positions.push({ name, start: lineStart })
        break
      }
      searchFrom = idx + name.length
    }
  }

  positions.sort((a, b) => a.start - b.start)
  const logsByName = {}
  positions.forEach((pos, i) => {
    const nextPositionStart = i + 1 < positions.length ? positions[i + 1].start : Infinity
    const titleLineEnd = output.indexOf('\n', pos.start)
    const searchFrom = titleLineEnd === -1 ? output.length : titleLineEnd + 1
    const footerStart = findNextUnindentedLineStart(output, searchFrom)
    const end = Math.min(nextPositionStart, footerStart)
    const block = output.slice(pos.start, end).trim()
    if (block) logsByName[pos.name] = block
  })
  return logsByName
}

// --- Synthetic CLI output, modeled on checkly's list.js verbose reporter ---
const NAME_A = 'Dynamic Form Check - UK Madrid (https://www.ukmadrid.com/)'
const NAME_B = 'Dynamic Form Check - UK Madrid (https://www.ukmadrid.com/contacto/)'

const sampleOutput = [
  'Running 2 checks in eu-central-1.',
  '',
  `\u2714 ${NAME_A} (12s)`,
  '    Logs',
  '      Resultado del env\u00edo: {"outcome":"SUCCESS"}',
  '',
  '    View result: https://app.checklyhq.com/results/aaa',
  '',
  `\u2716 ${NAME_B} (11s)`,
  '    Execution Error',
  '      Error: FALLO_REAL_DE_FORMULARIO: el formulario no cargo',
  '        at Object.<anonymous> (form-check.spec.ts:20:10)',
  '',
  '    View result: https://app.checklyhq.com/results/bbb',
  '',
  '2 total, 1 passed, 1 failed',
].join('\n')

const result = extractPerCheckLogs(sampleOutput, [NAME_A, NAME_B])

let ok = true
function assert(cond, msg) {
  if (!cond) {
    ok = false
    console.error('FAIL:', msg)
  } else {
    console.log('OK:', msg)
  }
}

assert(typeof result[NAME_A] === 'string', 'has a block for check A')
assert(result[NAME_A].includes('Resultado del env'), 'block A contains its console.log output')
assert(!result[NAME_A].includes('Execution Error'), 'block A does not leak into check B section')

assert(typeof result[NAME_B] === 'string', 'has a block for check B')
assert(result[NAME_B].includes('FALLO_REAL_DE_FORMULARIO'), 'block B contains its execution error')
assert(!result[NAME_B].includes('Resultado del env'), 'block B does not include check A logs')
assert(result[NAME_B].trim().endsWith('/bbb'), 'block B ends at "View result" line, excluding the trailing summary')
assert(!result[NAME_B].includes('total'), 'block B does not leak the CLI trailing summary footer')

console.log(ok ? '\nAll assertions passed.' : '\nSome assertions FAILED.')
process.exit(ok ? 0 : 1)
