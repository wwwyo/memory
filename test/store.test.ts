import { expect, test } from 'vitest';
import { DAY, storeWithClock } from './helpers.ts';

const owner = { speaker: 'owner', source: { kind: 'chat' as const, client: 'claude-code', conversationId: 'main' } };

test('recall returns the memory with the original record it came from', async () => {
  const { store } = storeWithClock();
  const { memoryId, recordId } = await store.remember({ ...owner, text: '猫の名前はモチ', lang: 'ja' });

  const [hit, ...rest] = await store.recall({ query: '猫の名前' });
  expect(rest).toEqual([]);
  expect(hit?.memoryId).toBe(memoryId);
  expect(hit?.content).toBe('猫の名前はモチ');
  expect(hit?.sources).toEqual([
    expect.objectContaining({
      id: recordId,
      text: '猫の名前はモチ',
      lang: 'ja',
      speaker: 'owner',
      source: owner.source,
    }),
  ]);
});

test('keeps the words in the language they were spoken in', async () => {
  const { store } = storeWithClock();
  await store.remember({ ...owner, text: 'Je préfère le thé', lang: 'fr' });
  const [hit] = await store.recall({ query: 'thé' });
  expect(hit?.content).toBe('Je préfère le thé');
  expect(hit?.lang).toBe('fr');
});

test('forgetting is overwriting: a superseded memory is no longer recalled, its record stays', async () => {
  const { store, clock } = storeWithClock();
  const old = await store.remember({ ...owner, text: '好きな席は窓側' });
  clock.now += DAY;
  const next = await store.remember({ ...owner, text: '好きな席は通路側', supersedes: [old.memoryId, 'unknown-id'] });

  expect(next.superseded).toEqual([old.memoryId]);
  const hits = await store.recall({ query: '好きな席' });
  expect(hits.map((h) => h.content)).toEqual(['好きな席は通路側']);
});

test('a memory that has been recalled outranks one that has faded', async () => {
  const { store, clock } = storeWithClock();
  const used = await store.remember({ ...owner, text: 'project seahorse memory' });
  const unused = await store.remember({ ...owner, text: 'project seahorse memory notes' });

  for (let i = 0; i < 5; i++) {
    clock.now += DAY;
    await store.recall({ query: 'seahorse', limit: 1 });
  }
  clock.now += 30 * DAY;

  const hits = await store.recall({ query: 'seahorse' });
  expect(hits.map((h) => h.memoryId)).toEqual([used.memoryId, unused.memoryId]);
  expect(hits[0]?.strength ?? 0).toBeGreaterThan(hits[1]?.strength ?? 0);
});

test('respects the limit and ignores memories that do not match', async () => {
  const { store } = storeWithClock();
  await store.remember({ ...owner, text: 'alpha one' });
  await store.remember({ ...owner, text: 'alpha two' });
  await store.remember({ ...owner, text: 'zzz' });
  expect(await store.recall({ query: 'alpha', limit: 1 })).toHaveLength(1);
  expect(await store.recall({ query: 'alpha' })).toHaveLength(2);
});
