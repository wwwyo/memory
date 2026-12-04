# 0007: Three kinds of fact, no tags, and only what is the owner's

Status: accepted (2026-12-04). Changes the fact's head of [0002](0002-markdown-memory.md) and what dreaming writes.

## Context

Every fact carried `about` tags (the people and projects it was about), written freely by the dreaming model. The owner did not trust free tags: each model names things its own way, and a tag repeats a name that is already in the fact's text, so a search for it only finds the same fact twice or finds facts that merely carry the tag. Facts had no kinds either, so a search could not tell a lasting truth from something that happened once.

Dreaming also tended to keep things any model already knows. A model carries general knowledge of its own; what it lacks is what is particular to one person.

## Decision

- **No tags.** `about` is gone from the fact's head and from the plan. Names are written in the text, and `rg` finds them there. A plan that sends `about` is refused by the schema.
- **One `kind` per fact, of three.** `kind` is the first line of the head and takes only these values; a plan with any other value is refused whole, before anything is written:
  - `semantic`: what is true of the owner and the people, projects, decisions and likes around them, whenever it was learned. When it changes, it is overwritten.
  - `episodic`: something that happened, on a day. Episodes pile up. Once they settle into something lasting, dreaming folds them into a semantic fact, by overwriting the semantic fact they belong to or adding a new one; the episodes themselves are not overwritten and stay.
  - `procedural`: how something is done.
- **No kind for the owner.** Facts about the owner themselves are `semantic`.
- **Only what is the owner's.** Dreaming writes only what is particular to the owner and those around them, never general knowledge a model already has. This holds when a fact is added and when episodes are folded into a semantic fact.
- **Folding keeps its sources.** A fact folded from earlier episodes may cite the sources those episodes already have, as well as lines of the day being dreamed; an overwrite may also keep its own fact's sources. Any other source, including another semantic or procedural fact's, is still refused, so every fact still points to raw log lines it was judged from.
- **Facts from before are upgraded on start.** Their `about` line is dropped and they get `kind: semantic` (also one whose kind was missing or not one of the three, such as `self`); every other line is kept. A name the tags held that the text does not mention is added to the end of the text (`About: ...`), so a search still finds the fact by it. Git first records them as they were, then the upgrade, in two commits; if Git cannot record them, they are left as they were until the next start. A fact with a valid kind and no tags is not touched.

## Consequences

- A plan from an older client (with `about`, or without `kind`) is refused until the client's model follows the new instructions, which come with every `dream_begin`.
- A search can narrow by kind (`rg 'kind: episodic' facts`).
- Every upgraded fact is semantic until dreaming overwrites it with another kind. Overwriting grades it Again, so a kind is changed only when the fact is corrected or folded anyway.
