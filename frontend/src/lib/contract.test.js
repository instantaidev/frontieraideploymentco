// AC-33 cross-suite contract check. The frontend keeps its own copy of the
// canonical 400 messages (CANONICAL_FIELD_ERRORS, from data/site.js); the
// backend keeps its own in its messages module. This test fails if the two
// lists differ, or if either drifts from the API contract table in
// requirements.md. The backend file is read from disk at test time only; it
// is never imported by product code (AC-S1).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CANONICAL_FIELD_ERRORS } from './enquiry.js'

const repoRoot = resolve(__dirname, '..', '..', '..')
const backendMessagesPath = resolve(repoRoot, 'backend', 'src', 'messages.js')
const requirementsPath = resolve(
  repoRoot,
  'docs',
  'sdlc',
  '001-lead-capture-backend',
  'requirements.md',
)

const FIELD_KEYS = ['name', 'email', 'company', 'workflow']
const sorted = (list) => [...list].sort()

async function loadBackendMessages() {
  const mod = await import(/* @vite-ignore */ pathToFileURL(backendMessagesPath).href)
  return mod.MESSAGES
}

// Rows of the "Canonical 400 messages" table: | key | condition | `message` |
function contractTable() {
  const md = readFileSync(requirementsPath, 'utf8')
  const start = md.indexOf('**Canonical 400 messages.**')
  const end = md.indexOf('**Frontend rendering rule.**', start)
  const section = md.slice(start, end)
  const rows = {}
  for (const line of section.split('\n')) {
    const m = /^\|\s*([a-z]+)\s*\|[^|]*\|\s*`([^`]+)`\s*\|\s*$/.exec(line)
    if (!m) continue
    ;(rows[m[1]] ??= []).push(m[2])
  }
  return rows
}

describe('AC-33 canonical message lists', () => {
  it('frontend CANONICAL_FIELD_ERRORS equals backend MESSAGES for every field key', async () => {
    const backend = await loadBackendMessages()
    expect(sorted(Object.keys(CANONICAL_FIELD_ERRORS))).toEqual(sorted(FIELD_KEYS))
    for (const key of FIELD_KEYS) {
      expect(sorted(CANONICAL_FIELD_ERRORS[key]), key).toEqual(
        sorted(Object.values(backend[key])),
      )
    }
  })

  it('backend has no extra field key the frontend does not know', async () => {
    const backend = await loadBackendMessages()
    const backendFieldKeys = Object.keys(backend).filter((k) => k !== 'body')
    expect(sorted(backendFieldKeys)).toEqual(sorted(FIELD_KEYS))
  })

  it('both lists match the requirements.md contract table exactly', async () => {
    const backend = await loadBackendMessages()
    const table = contractTable()
    expect(sorted(Object.keys(table))).toEqual(
      sorted([...FIELD_KEYS, 'body']),
    )
    for (const key of FIELD_KEYS) {
      expect(sorted(CANONICAL_FIELD_ERRORS[key]), `frontend ${key}`).toEqual(sorted(table[key]))
    }
    for (const key of Object.keys(table)) {
      expect(sorted(Object.values(backend[key])), `backend ${key}`).toEqual(sorted(table[key]))
    }
  })
})
