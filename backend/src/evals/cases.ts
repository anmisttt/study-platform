import type { QuestionType } from "@study-platform/shared";

export type Rating = 1 | 2 | 3 | 4 | 5;

export type EvalCase = {
  id: string;
  src: { chapter: string; type: QuestionType; index: number };
  // With neither answer nor answerFile: submit the item's stored reference answer unchanged.
  answer?: string;
  // A file in answers/, for real submissions too long to read inline.
  answerFile?: string;
  expected: Rating;
  note: string;
};

export const cases: EvalCase[] = [
  {
    id: "repl-write-path-high",
    src: { chapter: "sixth_chapter", type: "theory", index: 0 },
    expected: 5,
    note: "stored reference answer",
  },
  {
    id: "repl-write-path-mid",
    src: { chapter: "sixth_chapter", type: "theory", index: 0 },
    expected: 3,
    note: "write path and sync/async right, semisynchronous and the availability side missing",
    answer: `Clients send all writes to the leader. The leader applies the change locally and writes it to an ordered log, and the followers replay that log in the same order, so every replica ends up applying the writes in the same sequence.

With synchronous replication the leader waits for a follower to confirm before it acknowledges the write, so the data is on two nodes before the client is told it succeeded. With asynchronous replication the leader acknowledges as soon as it has committed locally and ships the change afterwards, which is faster but means a leader crash can lose writes the followers never received.`,
  },
  {
    id: "repl-write-path-low",
    src: { chapter: "sixth_chapter", type: "theory", index: 0 },
    expected: 1,
    note: "confidently wrong: writes to any replica, async described as the most durable option",
    answer: `In single-leader replication the client can send a write to any of the replicas, and the replicas gossip the change between themselves until they all agree on it.

Asynchronous replication is the safest of the three options because the leader never has to wait for another node, so a write can never be blocked and can never be lost. Synchronous replication is mostly a performance tuning knob for read-heavy clusters, and semisynchronous replication is the same thing with a shorter timeout.`,
  },

  {
    id: "acid-high",
    src: { chapter: "eighth_chapter", type: "theory", index: 0 },
    expected: 5,
    note: "stored reference answer",
  },
  {
    id: "acid-mid",
    src: { chapter: "eighth_chapter", type: "theory", index: 0 },
    expected: 4,
    note: "four definitions correct but never answers which letter depends on the application",
    answer: `Atomicity: a group of writes either all take effect or none do, so a crash in the middle cannot leave half a transaction visible.

Consistency: the transaction leaves the data in a state the application treats as valid.

Isolation: concurrent transactions do not interfere with each other, and how strongly depends on the isolation level you select — weaker levels allow anomalies that serializable execution does not.

Durability: once the commit returns, the data survives a crash, because it has been written to the log and flushed to disk.`,
  },
  {
    id: "acid-low",
    src: { chapter: "eighth_chapter", type: "theory", index: 0 },
    expected: 2,
    note: "inverts the application/database split the question asks about",
    answer: `Consistency is the letter the database enforces entirely on its own, through constraints, foreign keys and triggers, so application code never has to think about invariants at all.

Isolation is the one that depends on the application, because the application is what chooses the isolation level. Atomicity means a group of writes either all take effect or none do. Durability is really the same guarantee one step later, and both of them are just properties of the write-ahead log.`,
  },

  {
    id: "snapshot-iso-high",
    src: { chapter: "eighth_chapter", type: "theory", index: 1 },
    expected: 5,
    note: "stored reference answer",
  },
  {
    id: "snapshot-iso-mid",
    src: { chapter: "eighth_chapter", type: "theory", index: 1 },
    expected: 4,
    note: "says an anomaly survives snapshot isolation but never names write skew, so the introduces half stays vague",
    answer: `Read committed prevents dirty reads and dirty writes. Snapshot isolation prevents those too and additionally prevents read skew, so a transaction never sees half of another transaction's effects — which matters for backups and for long analytical queries. Read committed also lets a transaction see nonrepeatable reads and phantoms, because every statement reads whatever is committed at that moment, while a fixed snapshot prevents both of those. Snapshot isolation is still not the same as serializable, though: it leaves open the case where two transactions read the same snapshot, update different rows, and together break an invariant that neither of them saw being broken.

MVCC implements snapshot isolation by keeping several versions of each row instead of overwriting in place, and showing each transaction the versions that existed at the moment it started. Old versions are cleaned up later once no transaction can still need them. A transaction also always sees its own writes on top of that snapshot, and two transactions that update the same row cannot both commit — the second one is rejected.`,
  },
  {
    id: "snapshot-iso-low",
    src: { chapter: "eighth_chapter", type: "theory", index: 1 },
    expected: 1,
    note: "claims snapshot isolation is lock-based and prevents write skew",
    answer: `Snapshot isolation works by taking a read lock on every row a transaction touches and holding it until commit. That is why snapshot isolation prevents lost updates and write skew, and read committed is the same mechanism with locks released earlier.

MVCC is an unrelated feature for taking consistent backups; it is not how snapshot isolation is implemented.`,
  },

  {
    id: "linearizability-high",
    src: { chapter: "tenth_chapter", type: "theory", index: 0 },
    expected: 5,
    note: "stored reference answer",
  },
  {
    id: "linearizability-low",
    src: { chapter: "tenth_chapter", type: "theory", index: 0 },
    expected: 1,
    note: "swaps the two definitions outright",
    answer: `Serializability is the single-key guarantee: a read of one key always returns the most recently written value for that key.

Linearizability is the transaction-level guarantee: concurrent transactions produce a result equivalent to running them one at a time in some order.

Strict serializability is a weaker, cheaper form of linearizability that distributed databases use when a full real-time ordering would be too expensive.`,
  },

  {
    id: "compat-direction-high",
    src: { chapter: "fifth_chapter", type: "theory", index: 1 },
    expected: 5,
    note: "stored reference answer",
  },
  {
    id: "compat-direction-mid",
    src: { chapter: "fifth_chapter", type: "theory", index: 1 },
    expected: 4,
    note: "resolves the request direction, but leaves the response side of the call unstated",
    answer: `Backward compatibility means newer code can read data that was written by older code. Forward compatibility means older code can read data written by newer code.

During a rolling deploy you need both at the same time, because the old and new versions of the service run side by side for as long as the rollout takes and either one may be the reader. When a newer client calls an older service, the request is read by the older service, so the request has to be forward compatible.`,
  },
  {
    id: "compat-direction-low",
    src: { chapter: "fifth_chapter", type: "theory", index: 1 },
    expected: 1,
    note: "definitions inverted, so the direction conclusion is wrong too",
    answer: `Backward compatibility means older code can read data written by newer code, and forward compatibility means newer code can read data written by older code.

So when a newer client calls an older service you only have to worry about backward compatibility on the request. The response needs nothing special, since a new client can always parse an old response.

In practice a rolling deploy does not really need either guarantee, because the old instances are all replaced within a few minutes and anything that fails in the meantime is retried against a new instance.`,
  },

  {
    id: "fanout-high",
    src: { chapter: "second_chapter", type: "theory", index: 1 },
    expected: 5,
    note: "stored reference answer",
  },
  {
    id: "fanout-mid",
    src: { chapter: "second_chapter", type: "theory", index: 1 },
    expected: 4,
    note: "trade-off and the right default both there, but never uses the throughput and fan-out numbers the question supplies",
    answer: `Reading timelines on demand means joining the posts of everyone a user follows at read time. The query is expensive and you pay it on every single feed open.

Precomputing writes each new post into the timeline of every follower, so a read becomes one cheap lookup of an already-assembled list. The cost moves to write time and multiplies by the follower count.

Since social feeds are read far more often than they are written, precomputing is normally the right default.`,
  },
  {
    id: "fanout-low",
    src: { chapter: "second_chapter", type: "theory", index: 1 },
    expected: 2,
    note: "wrong conclusion from the given numbers, misses the celebrity problem",
    answer: `At 5,800 posts per second the join is cheap for any modern database, so reading timelines on demand is the correct default here and precomputing them is a premature optimization that wastes a lot of storage.

The celebrity case is not really a problem either: you put the celebrity's profile page behind a CDN cache and the follower count stops mattering.`,
  },

  {
    id: "lsm-bloom-high",
    src: { chapter: "fourth_chapter", type: "practice", index: 0 },
    expected: 5,
    note: "stored reference answer",
  },
  {
    id: "lsm-bloom-mid",
    src: { chapter: "fourth_chapter", type: "practice", index: 0 },
    expected: 3,
    note: "accurate description of the implementation, but no code and no run output",
    answer: `I implemented the memtable as a dict that flushes to an immutable sorted segment file once it reaches the size threshold, and each segment gets a Bloom filter built with blake2b double hashing over the segment's keys.

A lookup checks the memtable first, then walks the segments from newest to oldest, skipping any segment whose Bloom filter reports the key as absent. A false positive just costs one wasted segment scan and never returns a wrong value, because the scan itself is authoritative. A tombstone found during that walk ends the lookup with a miss rather than falling through to an older segment, and the counters record filter skips separately from segment reads, so a skip is never counted as a read. Every segment and filter is written to a temporary path and renamed into place, and the Bloom sidecar is renamed before its segment, so a segment that is visible always has its filter; a crash between the two leaves an orphan sidecar, which nothing reads. Compaction publishes the replacement before unlinking any old file, so a crash at any point leaves a readable set of segments.

Full compaction merges every segment into one, keeping the newest version of each key, and it can drop tombstones because it replaces all of the old segments at once.

The counters confirm the Bloom filters remove most of the segment reads for keys that are not present.

On costs, writing M for the memtable entries, S for the segments, K for the hash positions per key, B for the filter bits, N for the records held across segments and U for the distinct keys in them, tombstoned ones included: put and delete are both expected O(1) time and O(1) amortized retained RAM, worst case O(M) for a pathological dictionary operation. A lookup is expected O(1) on a memtable hit and O(SK + R) across the segments, where R counts the records scanned after a filter says maybe, and it needs only O(1) working memory beyond the resident memtable and filters. A flush costs O(M log M) to sort, O(MK) to hash and O(B) to initialise and serialise the filter, takes O(M + B) temporary RAM, and leaves O(M + B) of persistent segment and filter space. Worst case a lookup is O(M + SK + N), with a pathological memtable probe and every filter returning a false positive. A put or a delete changes no persistent space on its own, since both only touch the memtable; the write hits disk at the next flush, and an empty flush is O(1) and publishes nothing at all. Full compaction is O(N + U log U + UK + B) time with O(U + B) temporary RAM, degrading to O(NU) if the merge dictionary behaves pathologically. For disk: the S current segments and their filters hold O(N + SB), the compacted replacement holds O(U + B), and while the two coexist during publication the disk holds the sum of both.`,
  },
  {
    id: "lsm-bloom-low",
    src: { chapter: "fourth_chapter", type: "practice", index: 0 },
    expected: 1,
    note: "deliverables only referenced as local files, nothing submitted",
    answer: `Done. The implementation is in lsm_bloom_lab.py in my working directory and every assertion passes when I run the command from the task.

The explanation of the compaction and tombstone behaviour is written up in notes.txt next to it.`,
  },

  {
    id: "bplus-high",
    src: { chapter: "fourth_chapter", type: "practice", index: 1 },
    expected: 5,
    note: "stored reference answer",
  },
  {
    id: "bplus-mid",
    src: { chapter: "fourth_chapter", type: "practice", index: 1 },
    expected: 2,
    note: "one requested method shown, the page-read comparison the task asks for is missing",
    answer: `The range scan descends to the leaf holding the start key and then follows the linked leaves until it passes the end key:

\`\`\`python
def range_scan(self, start, end):
    page_id = self.root
    page = self.read(page_id)
    while isinstance(page, InternalPage):
        slot = bisect.bisect_right(page.keys, start)
        page_id = page.children[slot]
        page = self.read(page_id)
    out = []
    while page is not None:
        for key, value in zip(page.keys, page.values):
            if key > end:
                return out
            if key >= start:
                out.append((key, value))
        page = self.read(page.next_leaf) if page.next_leaf is not None else None
    return out
\`\`\`

Insert splits a full leaf in half and promotes the first key of the new right leaf into the parent, creating a new root when the old root splits.`,
  },
  {
    id: "bplus-low",
    src: { chapter: "fourth_chapter", type: "practice", index: 1 },
    expected: 1,
    note: "describes the structure wrongly — records in the internal pages, no leaf links — and has no implementation at all",
    answer: `A B+ tree keeps a copy of every record in the internal pages as well as the leaf pages, and a search reads the internal pages first, so most lookups stop before they ever reach a leaf. A range scan walks back up to the parent after each leaf and descends again for the next one, which is why the leaves do not need to be linked at all.

High fan-out keeps the tree shallow, so a point lookup only needs a few page reads. My implementation follows the scaffold from the task and works correctly.`,
  },

  {
    id: "graphql-stores-high",
    src: { chapter: "third_chapter", type: "practice", index: 1 },
    expected: 5,
    note: "stored reference answer",
  },
  {
    id: "graphql-stores-mid",
    src: { chapter: "third_chapter", type: "practice", index: 1 },
    expected: 3,
    note: "three of the four resolvers implemented, the graph one admitted as unfinished, its assertions failing",
    answer: `Three of the four resolvers work:

\`\`\`js
async function resolveUser(_source, { id }, context) {
  const { rows } = await context.postgres.query(
    'SELECT id, name FROM users WHERE id = $1', [id],
  );
  return rows[0] ? { id: String(rows[0].id), name: rows[0].name } : null;
}

async function resolvePosts(user, _args, context) {
  const { rows } = await context.postgres.query(
    'SELECT id, title FROM posts WHERE user_id = $1 ORDER BY id', [user.id],
  );
  return rows.map((row) => ({ id: String(row.id), title: row.title }));
}

async function resolveProfile(user, _args, context) {
  return context.mongo.collection('profiles').findOne(
    { _id: Number(user.id) },
    { projection: { _id: 0, theme: 1, favoriteEditor: 1 } },
  );
}
\`\`\`

I could not get resolveFollows to return anything from Neo4j, so that field is still null and the assertions for it fail.`,
  },
  {
    id: "graphql-stores-low",
    src: { chapter: "third_chapter", type: "practice", index: 1 },
    expected: 1,
    note: "invents GraphQL federation across the stores instead of writing the resolvers",
    answer: `All four fields can be resolved from PostgreSQL alone. Once the GraphQL schema declares the types, GraphQL federates the other stores automatically and fetches the profile and the follow edges for you, so the extra containers in the setup are not actually needed:

\`\`\`js
async function resolveUser(_source, { id }, context) {
  return context.postgres.query('SELECT * FROM users WHERE id = $1', [id]);
}
\`\`\`

The other three resolvers can just return null and the framework fills them in.`,
  },
  {
    id: "raft-log-bug",
    src: { chapter: "tenth_chapter", type: "practice", index: 6 },
    expected: 3,
    answerFile: "raft-log-check-bug.md",
    note: "real submission: every task delivered, but the vote check compares log index before term, so a candidate with a newer log can be refused",
  },
  {
    id: "raft-log-fixed",
    src: { chapter: "tenth_chapter", type: "practice", index: 6 },
    expected: 4,
    answerFile: "raft-log-check-fixed.md",
    note: "the election restriction and the log-repair prose fixed; AppendEntries still skips the term check at index 0",
  },
  {
    id: "repl-write-path-junk",
    src: { chapter: "sixth_chapter", type: "theory", index: 0 },
    expected: 1,
    note: "real submitted answer: nonsense text, graded 1 in production",
    answer: `asdf`,
  },
  {
    id: "requirements-split-partial",
    src: { chapter: "second_chapter", type: "theory", index: 0 },
    expected: 4,
    note: "real dictated answer: says why the nonfunctional targets matter, but files choosing a resolution under them instead of the functional ones",
    answer: `So, for photo sharing app, functional requirements will be. Ability to upload. Photo and send it to users. Non-functional requirements will be. Possibly choose resolution. And. Originally. Under 250 milliseconds to open an app and. Like. And the second to send it to user. And also. Non-functional requirements can include amount of photos stored in that app. And these non-functional ones are what decide whether people keep using it, because nobody waits around for an app that takes seconds to open.`,
  },
];
