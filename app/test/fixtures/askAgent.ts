import type { Store } from '../../src/main/store'

// All names and meetings in this evaluation are fictional. Local noon keeps date tests independent of timezone.
export const now = new Date(2026, 10, 25, 15).getTime()
const date = (day: number) => new Date(2026, 10, day, 12).getTime()
export const meetings = [
  ['s25', 'Standup', 25, 'Mira Vale', 'The release is ready. You will publish the checklist.', 'The build passed. The release is ready.'],
  ['s24', 'Standup', 24, 'Mira Vale', 'The login bug is fixed. You will test the upgrade.', 'The login bug was a stale cookie.'],
  ['s20', 'Standup', 20, 'Niko Reed', 'The release was blocked by a migration.', 'We need to backfill the account table.'],
  ['s18', 'Standup', 18, 'Niko Reed', 'The beta opened to ten teams.', 'Ten teams joined the beta.'],
  ['s11', 'Standup', 11, 'Mira Vale', 'The prototype was approved.', 'The prototype passed review.'],
  ['c25', 'Cedar / Northstar', 25, 'Tess Rowan', 'Cedar accepted thirty dollars per seat. You will send the quote.', 'Tess Rowan said pricing at thirty dollars per seat works for fifty seats.'],
  ['c23', 'Cedar / Northstar', 23, 'Tess Rowan', 'Cedar requested audit logs and annual billing.', 'Tess Rowan said audit logs are required before signing.'],
  ['c17', 'Birch customer call', 17, 'Oren Lake', 'Birch needs offline access. You will share a demo.', 'Oren Lake said the train has no internet so offline access matters.'],
  ['c10', 'Maple customer call', 10, 'Lena Moss', 'Maple renewed for twelve months.', 'Lena Moss agreed to a twelve month renewal.'],
  ['o24', 'Mira 1:1', 24, 'Mira Vale', 'Mira wants to mentor a new engineer. You will arrange a pairing session.', 'Mira Vale said mentoring is her next goal.'],
  ['o16', 'Niko 1:1', 16, 'Niko Reed', 'Niko needs quieter mornings for focused work.', 'Niko Reed asked to move check-ins to afternoons.'],
  ['r19', 'Launch readiness', 19, 'Lena Moss', 'The launch date is December 3. You will draft the announcement.', 'Lena Moss confirmed December 3 for launch.'],
  ['d12', 'Design review', 12, 'Oren Lake', 'The sidebar will use text labels.', 'Oren Lake said icons alone were confusing.'],
  ['p5', 'Planning', 5, 'Tess Rowan', 'The budget is eight thousand dollars.', 'Tess Rowan set an eight thousand dollar budget.'],
] as const

export type EvalCase = { question: string; expected: string[]; facts: string[]; kind: 'title' | 'date' | 'person' | 'across' | 'follow' | 'ambiguous' | 'missing' | 'scope'; toolUse?: 'required' | 'none'; userActions?: string[]; scope?: string[]; history?: { question: string; answer: string }[]; follow?: string[] }
const item = (kind: EvalCase['kind'], question: string, expected: string[], facts: string[], extra: Partial<EvalCase> = {}): EvalCase => ({ kind, question, expected, facts, ...extra })
export const cases: EvalCase[] = [
  item('title', 'What was standup about today?', ['s25'], ['release', 'checklist'], { toolUse: 'none' }),
  item('title', 'What was STANDUP about yesterday?', ['s24'], ['login', 'upgrade']),
  item('title', 'What did Cedar / Northstar decide today?', ['c25'], ['thirty', 'quote'], { userActions: ['quote'] }),
  item('title', 'What happened in Launch readiness?', ['r19'], ['December 3']),
  item('title', 'What did Design review decide?', ['d12'], ['text labels']),
  item('title', 'What was Planning about?', ['p5'], ['eight thousand']),
  item('title', 'What happened at the Birch customer call?', ['c17'], ['offline']),
  item('title', 'How did Maple customer call go?', ['c10'], ['twelve months']),
  item('date', 'What happened today?', ['s25', 'c25'], ['release', 'thirty']),
  item('date', 'What happened yesterday?', ['s24', 'o24'], ['login', 'mentor']),
  item('date', 'What happened on Friday?', ['s20'], ['migration']),
  item('date', 'What happened on November 19?', ['r19'], ['December 3']),
  item('date', 'What happened on November 5?', ['p5'], ['eight thousand']),
  item('date', 'What happened on November 12?', ['d12'], ['text labels']),
  item('person', 'What did Tess say about pricing?', ['c25'], ['thirty', 'fifty'], { toolUse: 'required' }),
  item('person', 'What did Oren say about offline access?', ['c17'], ['train'], { toolUse: 'required' }),
  item('person', 'What did Mira say about mentoring?', ['o24'], ['engineer']),
  item('person', 'What did Niko need for focused work?', ['o16'], ['mornings']),
  item('person', 'What did Lena say about launch?', ['r19'], ['December 3']),
  item('person', 'What did Tess require before signing?', ['c23'], ['audit logs']),
  item('across', 'My to-dos this week', ['s25', 's24', 'c25', 'o24'], ['checklist', 'upgrade', 'quote', 'pairing']),
  item('across', 'What did customers ask for last week?', ['c17'], ['offline']),
  item('across', 'How did standup change over the past 14 days?', ['s25', 's24', 's20', 's18'], ['release', 'login', 'migration', 'beta']),
  item('across', 'What has Cedar asked for?', ['c25', 'c23'], ['thirty', 'audit logs', 'annual']),
  item('across', 'What are the action items in my customer calls?', ['c25', 'c17'], ['quote', 'demo'], { scope: ['customers'] }),
  item('follow', 'And how many seats?', ['c25'], ['fifty'], { toolUse: 'required', history: [{ question: 'What did Cedar agree to today?', answer: 'Thirty dollars per seat.' }], follow: ['c25'] }),
  item('follow', 'Why was it blocked?', ['s20'], ['migration', 'backfill'], { toolUse: 'required', history: [{ question: 'What happened in standup on Friday?', answer: 'The release was blocked by a migration.' }], follow: ['s20'] }),
  item('follow', 'What should I do next?', ['o24'], ['pairing'], { history: [{ question: 'What did Mira want in our 1:1?', answer: 'She wants to mentor a new engineer.' }], follow: ['o24'] }),
  item('follow', 'What date was that?', ['r19'], ['December 3'], { history: [{ question: 'What was Launch readiness about?', answer: 'The launch date was confirmed.' }], follow: ['r19'] }),
  item('ambiguous', 'What was standup about?', [], ['?']),
  item('ambiguous', 'What happened in Cedar / Northstar?', [], ['?']),
  item('ambiguous', 'What happened in the call?', [], ['?']),
  item('missing', 'What is the office door code?', [], ["don't hold"], { toolUse: 'required' }),
  item('missing', 'What did we decide on Sunday?', [], ["don't hold"], { toolUse: 'required' }),
  item('missing', 'What is the signed contract number?', [], ["don't hold"], { toolUse: 'required' }),
  item('missing', 'What was the old Working session title about?', [], ["don't hold"], { toolUse: 'required' }),
  item('scope', 'What was decided?', ['s25'], ['release'], { scope: ['s25'] }),
  item('scope', 'What did customers decide today?', ['c25'], ['thirty'], { scope: ['customers'] }),
  item('scope', 'What did we decide about the sidebar?', ['d12'], ['text labels'], { scope: ['product'] }),
  item('scope', 'What did Cedar say about pricing?', [], ["don't hold"], { toolUse: 'required', scope: ['product'] }),
]

export function seed(store: Store) {
  const ids: Record<string, string> = {}
  for (const [id, title, day, person, summary, transcript] of meetings) {
    const m = store.createMeeting({ title: id === 'r19' ? 'Working session' : title, startedAt: date(day), endedAt: date(day) + 3600000, attendees: [{ name: person, email: null }], state: 'done', eventId: null, app: null })
    ids[id] = m.id
    if (id === 'r19') store.updateMeeting(m.id, { title })
    store.setNotes(m.id, { enhanced: summary })
    store.addSegments([{ meetingId: m.id, track: 'them', speaker: person, text: transcript, startMs: 60000, endMs: 90000 }])
  }
  for (const [name, members] of [['customers', ['c25', 'c23', 'c17', 'c10']], ['product', ['r19', 'd12']]] as const) {
    ids[name] = store.createFolder(name).id
    for (const id of members) store.addToFolder(ids[name], ids[id])
  }
  return ids
}

/** A tool-free answer is a failure on marked retrieval cases, even if it guesses the right facts. */
export const toolUsePass = (test: EvalCase, rounds: number): boolean =>
  test.toolUse === 'required' ? rounds > 0 : test.toolUse === 'none' ? rounds === 0 : true


/** Supplemental ownership check; the original meeting and fact expectations stay unchanged. */
export const ownershipPass = (test: EvalCase, answer: string): boolean => (test.userActions ?? []).every(action =>
  answer.toLowerCase().split(/[.!?;\n]/).some(sentence => sentence.includes(action.toLowerCase()) && /\b(you|your)\b/.test(sentence)))
