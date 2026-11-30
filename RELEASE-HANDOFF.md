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

## Branches waiting to be integrated

Nothing below is merged, and `main` is unchanged.

| Branch | Holds |
|---|---|
| `feature/home-art` | the Today composition |
| `feature/app-wide-ui-polish` | the four header patterns and the spacing system |
| `feature/interactive-bible` | the Bible tab as a bound book |
| `feature/scripture-memory` | one passage at a time, plus the weekly set |
| `feature/native-prep` | the repository prepared to cross to a Mac |

Suggested order, each rebased on the last: `home-art` →
`app-wide-ui-polish` → `interactive-bible` → `scripture-memory`. That is a
minor release, not a patch.

`feature/native-prep` is independent of the other four and is gated on
decisions that are still open — see `PROJECT-STATUS.json`.

## Before any of it ships

- `npm run verify` green, Scripture and Bible hashes unchanged
- the visual and motion work reviewed on a physical phone, in both
  appearances, with Large Text and with Reduced Motion
- `APP_UPDATES` written and `npm run config:sync` run (rule 25)
- production checked after the push, not assumed from it
