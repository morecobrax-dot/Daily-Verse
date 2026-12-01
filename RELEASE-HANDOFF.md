# Release handoff

Decisions that are settled, and what still has to happen before the work on
the current feature branches reaches a reader. This file records *resolved*
decisions so they are not reopened; `PROJECT-STATUS.json` records what is
still open.

## Settled

### Scripture Memory — the weekly passage set

**Option B. 1 Corinthians 10:13 is retained.** Philippians 4:12–13 remains
available for intentional, user-selected memorisation; it is not put into
the weekly set.

The question was whether the weekly passages should carry Philippians
4:12–13 in place of 1 Corinthians 10:13. They are not interchangeable: one
is about endurance under temptation, the other about contentment in plenty
and in want. Both belong in the app; only one belongs in a set a reader is
handed week by week without choosing it, and the endurance passage is the
one a reader in difficulty is more likely to need to have by heart.

This decision belongs to the `feature/scripture-memory` branch. **It is
recorded here and nothing on that branch was changed to record it** — the
branch is untouched by the interactive-Bible work.

### The two Chinese editions, retired in v1.15.0

**Retired:** `cmn-cu89s` (Chinese Union Version, simplified) and
`cmn-cu89t` (Chinese Union Version, traditional).

Nothing was wrong with either. Both are Public Domain, Redistributable
and Certified; both were audited and shipped from v1.9.0 to v1.14.2. They
were withdrawn because the owner asked for it.

**Retained:** World English Bible Classic, Berean Standard Bible,
American Standard Version (1901), Reina Valera 1909, Luther 1912. Their
bytes did not change — 350 files re-derive from the pinned archives byte
for byte, every dataset hash is identical, and the daily hash is
untouched.

**Kept, not deleted.** Both editions stay in `scripts/corpus.js` marked
`held` with a new `retired` field, so:

- their archives stay pinned by SHA-256 in `data/corpus.lock.json`;
- `npm run versify` still audits them and still reports them SAFE, with
  their recorded chapter reviews attached;
- the evidence that the bytes shipped for a year were faithful copies is
  still in the repository.

Their digests left the protected set in CONTRACT 45, which is what rule
53 step 7 asks of a release that changes what ships. Their built files
under `data/bible/` are gone.

**Migrated.** Everything a reader keeps — saved verses, highlights,
notes, the day ledger, the reading position — is addressed by canonical
id and names no edition, so the retirement cannot touch it. Two things
did need handling:

| What | What happens |
|---|---|
| A stored translation preference | Falls back to World English Bible Classic, the stored value is normalised once, and the reader is told in both edition names |
| A Scripture Memory passage locked to a retired edition | The record is kept and still names its edition. The screen says that edition is no longer included, that its words cannot be shown, and offers to begin the same passage again in an edition that ships — stating that the wording will change. It never substitutes another edition's words, and never offers a Try again that would never succeed |

`RETIRED_TRANSLATIONS` in `index.html` carries each one's title,
abbreviation, language and book names — about 2.4 KB — so an old record
describes itself truthfully instead of being relabelled as the default.
It is generated from the lock, not typed.

## Branches

`release/1.15.0` integrates, in ancestry order:

| Branch | Holds | How it got in |
|---|---|---|
| `feature/home-art` | the Today composition | already an ancestor |
| `feature/app-wide-ui-polish` | the header patterns and the spacing system | already an ancestor |
| `feature/interactive-bible` | the Bible tab as a bound book | the branch point |
| `feature/scripture-memory` | one passage at a time, plus the weekly set | merged |

`feature/native-prep` is **not** in this release. Native packaging is a
separate piece of work, gated on decisions that are still open — see
`PROJECT-STATUS.json`.

## Release gates

- [x] `npm run verify` green
- [x] Scripture and Bible hashes unchanged
- [x] `APP_UPDATES` written and `npm run config:sync` run (rule 25)
- [x] the urgent-help check on a physical iPhone — run by the owner on a
      physical device on 2026-11-30 and confirmed correct for all four
      actions: *Text 988* and the Spanish *AYUDA* link open Messages
      addressed to 988 rather than the dialler, *Call 988* opens the phone,
      and *Chat* opens the 988 Lifeline site. Every handoff was cancelled;
      no crisis service was contacted.
- [x] production checked after the push, not assumed from it — GitHub Pages
      built 15e8d90 and the live site serves 1.15.0. Nine deployed files were
      compared to their git blobs and every one is byte-identical; the two
      retired editions return 404 and the five retained ones 200. Fifty-nine
      checks were then run against the live site in a real browser as a
      phone, including a reader whose edition was retired: 59 passed, 0
      failed.

## Released

v1.15.0 is live at <https://morecobrax-dot.github.io/Daily-Verse/>, served
from `main` at the merge commit 15e8d90. The rollback reference is c11c3d9
(v1.14.2): revert the merge commit and push.
